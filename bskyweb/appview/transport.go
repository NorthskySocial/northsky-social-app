// Package appview provides an HTTP transport wrapper for unauthenticated
// server-side AppView GET requests with bounded in-memory caching,
// singleflight deduplication, 429 rate-limit cooldown, stale-if-error
// fallback, and automatic failover to a secondary AppView host.
//
// northsky: isolated in its own package so bskyweb and embedr can harden
// embed/preview fetches without invasive edits to upstream handlers.
package appview

import (
	"bytes"
	"container/list"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	// DefaultFallbackHost is the public CDN-backed AppView used when the
	// primary AppView rate-limits (429) or fails (5xx / transport error).
	DefaultFallbackHost = "https://public.api.bsky.app"

	DefaultCacheTTL          = 60 * time.Second
	DefaultStaleTTL          = 10 * time.Minute
	DefaultMaxEntries        = 10_000
	DefaultMaxBodyBytes      = 1 << 20 // 1 MiB
	DefaultRateLimitCooldown = 30 * time.Second
	DefaultUpstreamTimeout   = 10 * time.Second

	minRateLimitCooldown = 1 * time.Second
	maxRateLimitCooldown = 5 * time.Minute
	minMaxReadBytes      = 4 << 20 // 4 MiB safety cap for uncached responses
)

// Options configures a caching and fallback AppView Transport.
type Options struct {
	// Base is the underlying RoundTripper. Defaults to http.DefaultTransport.
	Base http.RoundTripper
	// FallbackHost is an optional secondary AppView base URL (e.g.
	// "https://public.api.bsky.app") tried when primary returns 429, 5xx,
	// or a transport error.
	FallbackHost string
	// CacheTTL controls how long HTTP 200 GET responses stay fresh in memory.
	// Values <= 0 disable caching (singleflight + fallback still apply).
	CacheTTL time.Duration
	// StaleTTL controls how long an expired cached entry may still be served
	// if both primary and fallback fail. When CacheTTL > 0 and StaleTTL == 0,
	// defaults to DefaultStaleTTL. Negative values disable stale-if-error.
	StaleTTL time.Duration
	// MaxEntries bounds the in-memory LRU cache size. Defaults to DefaultMaxEntries.
	MaxEntries int
	// MaxBodyBytes bounds the size of any single cached response body.
	// Defaults to DefaultMaxBodyBytes.
	MaxBodyBytes int64
	// RateLimitCooldown is how long to bypass the primary AppView after a 429
	// when Retry-After is absent. Defaults to DefaultRateLimitCooldown.
	RateLimitCooldown time.Duration
	// UpstreamTimeout bounds each individual upstream HTTP attempt.
	// Defaults to DefaultUpstreamTimeout.
	UpstreamTimeout time.Duration
	// Now overrides the clock for deterministic testing.
	Now func() time.Time
	// OnFallback is invoked when a request fails over from primary to fallback.
	OnFallback func(reason string, fallbackURL *url.URL)
}

// ResolveFallbackHost picks the fallback AppView base URL given the primary
// host and optional user-configured fallback value.
//
// When explicitlySet is true, empty/"none"/"off"/"false"/"disabled" disables
// fallback; any other valid URL with a different origin is used.
// When explicitlySet is false, localhost primaries stay local (no fallback)
// while non-local primaries default to DefaultFallbackHost (unless they
// already point at DefaultFallbackHost).
func ResolveFallbackHost(primaryHost, configuredFallback string, explicitlySet bool) string {
	primaryURL := parseBaseURL(primaryHost)

	if explicitlySet {
		trimmed := strings.TrimSpace(configuredFallback)
		switch strings.ToLower(trimmed) {
		case "", "none", "off", "false", "disabled":
			return ""
		}
		fb := parseBaseURL(trimmed)
		if fb == nil || sameOrigin(primaryURL, fb) {
			return ""
		}
		return strings.TrimRight(fb.String(), "/")
	}

	if primaryURL == nil || isLocalHost(primaryURL.Hostname()) {
		return ""
	}
	fb := parseBaseURL(DefaultFallbackHost)
	if fb == nil || sameOrigin(primaryURL, fb) {
		return ""
	}
	return strings.TrimRight(fb.String(), "/")
}

// Transport wraps an http.RoundTripper with LRU caching, singleflight
// coalescing, 429 cooldown, stale-if-error, and AppView fallback.
type Transport struct {
	base              http.RoundTripper
	fallbackURL       *url.URL
	cacheTTL          time.Duration
	staleTTL          time.Duration
	maxEntries        int
	maxBodyBytes      int64
	maxReadBytes      int64
	rateLimitCooldown time.Duration
	upstreamTimeout   time.Duration
	now               func() time.Time
	onFallback        func(reason string, fallbackURL *url.URL)

	group singleflight.Group

	mu      sync.Mutex
	entries map[string]*list.Element
	lru     *list.List

	cooldownMu    sync.Mutex
	cooldownUntil time.Time
}

type cacheEntry struct {
	key        string
	resp       *bufferedResponse
	expiresAt  time.Time
	staleUntil time.Time
}

type bufferedResponse struct {
	status     string
	statusCode int
	proto      string
	protoMajor int
	protoMinor int
	header     http.Header
	body       []byte
}

func (b *bufferedResponse) toHTTPResponse(req *http.Request) *http.Response {
	header := b.header.Clone()
	if header == nil {
		header = make(http.Header)
	}
	header.Del("Transfer-Encoding")
	header.Set("Content-Length", strconv.Itoa(len(b.body)))
	return &http.Response{
		Status:        b.status,
		StatusCode:    b.statusCode,
		Proto:         b.proto,
		ProtoMajor:    b.protoMajor,
		ProtoMinor:    b.protoMinor,
		Header:        header,
		Body:          io.NopCloser(bytes.NewReader(b.body)),
		ContentLength: int64(len(b.body)),
		Request:       req,
	}
}

// NewTransport constructs a hardened AppView RoundTripper.
func NewTransport(opts Options) *Transport {
	base := opts.Base
	if base == nil {
		base = http.DefaultTransport
	}
	maxEntries := opts.MaxEntries
	if maxEntries <= 0 {
		maxEntries = DefaultMaxEntries
	}
	maxBodyBytes := opts.MaxBodyBytes
	if maxBodyBytes <= 0 {
		maxBodyBytes = DefaultMaxBodyBytes
	}
	maxReadBytes := maxBodyBytes * 4
	if maxReadBytes < minMaxReadBytes {
		maxReadBytes = minMaxReadBytes
	}
	cooldown := opts.RateLimitCooldown
	if cooldown <= 0 {
		cooldown = DefaultRateLimitCooldown
	}
	upstreamTimeout := opts.UpstreamTimeout
	if upstreamTimeout <= 0 {
		upstreamTimeout = DefaultUpstreamTimeout
	}
	staleTTL := opts.StaleTTL
	if opts.CacheTTL > 0 && staleTTL == 0 {
		staleTTL = DefaultStaleTTL
	} else if staleTTL < 0 {
		staleTTL = 0
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}

	return &Transport{
		base:              base,
		fallbackURL:       parseBaseURL(opts.FallbackHost),
		cacheTTL:          opts.CacheTTL,
		staleTTL:          staleTTL,
		maxEntries:        maxEntries,
		maxBodyBytes:      maxBodyBytes,
		maxReadBytes:      maxReadBytes,
		rateLimitCooldown: cooldown,
		upstreamTimeout:   upstreamTimeout,
		now:               nowFn,
		onFallback:        opts.OnFallback,
		entries:           make(map[string]*list.Element),
		lru:               list.New(),
	}
}

// RoundTrip implements http.RoundTripper.
func (t *Transport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Method != http.MethodGet || req.Header.Get("Authorization") != "" {
		return t.base.RoundTrip(req)
	}

	key := req.URL.RequestURI()
	now := t.now()

	if fresh, _ := t.getCached(key, now); fresh != nil {
		return fresh.toHTTPResponse(req), nil
	}

	ch := t.group.DoChan(key, func() (any, error) {
		return t.fetch(req, key)
	})

	select {
	case <-req.Context().Done():
		return nil, req.Context().Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		return res.Val.(*bufferedResponse).toHTTPResponse(req), nil
	}
}

func (t *Transport) fetch(req *http.Request, key string) (*bufferedResponse, error) {
	now := t.now()
	fresh, stale := t.getCached(key, now)
	if fresh != nil {
		return fresh, nil
	}

	// Detach caller cancellation so one client hanging up cannot abort a
	// coalesced upstream fetch shared with other callers; bound it instead
	// with upstreamTimeout.
	baseCtx := context.WithoutCancel(req.Context())
	hasFallback := t.fallbackURL != nil && !sameOrigin(req.URL, t.fallbackURL)

	if hasFallback && t.inCooldown(now) {
		fbReq := rewriteRequestTarget(req, t.fallbackURL)
		fbResp, fbErr := t.doAttempt(baseCtx, fbReq)
		return t.finalize(key, fbResp, fbErr, stale)
	}

	primaryResp, primaryErr := t.doAttempt(baseCtx, req)
	if primaryErr == nil && primaryResp.statusCode == http.StatusTooManyRequests {
		t.recordRateLimit(t.now(), primaryResp.header.Get("Retry-After"))
	}

	if shouldFallback(primaryResp, primaryErr) && hasFallback {
		fbReq := rewriteRequestTarget(req, t.fallbackURL)
		if t.onFallback != nil {
			t.onFallback(fallbackReason(primaryResp, primaryErr), fbReq.URL)
		}
		fbResp, fbErr := t.doAttempt(baseCtx, fbReq)
		return t.finalize(key, fbResp, fbErr, stale)
	}

	return t.finalize(key, primaryResp, primaryErr, stale)
}

func (t *Transport) finalize(key string, resp *bufferedResponse, err error, stale *bufferedResponse) (*bufferedResponse, error) {
	if err == nil && resp.statusCode == http.StatusOK {
		t.putCached(key, resp, t.now())
		return resp, nil
	}
	if stale != nil && shouldFallback(resp, err) {
		return stale, nil
	}
	return resp, err
}

func (t *Transport) doAttempt(baseCtx context.Context, req *http.Request) (*bufferedResponse, error) {
	ctx, cancel := context.WithTimeout(baseCtx, t.upstreamTimeout)
	defer cancel()

	attemptReq := req.Clone(ctx)
	resp, err := t.base.RoundTrip(attemptReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, t.maxReadBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(body)) > t.maxReadBytes {
		return nil, fmt.Errorf("appview response exceeded %d bytes", t.maxReadBytes)
	}

	return &bufferedResponse{
		status:     resp.Status,
		statusCode: resp.StatusCode,
		proto:      resp.Proto,
		protoMajor: resp.ProtoMajor,
		protoMinor: resp.ProtoMinor,
		header:     resp.Header.Clone(),
		body:       body,
	}, nil
}

func (t *Transport) getCached(key string, now time.Time) (fresh *bufferedResponse, stale *bufferedResponse) {
	if t.cacheTTL <= 0 {
		return nil, nil
	}
	t.mu.Lock()
	defer t.mu.Unlock()

	elem, ok := t.entries[key]
	if !ok {
		return nil, nil
	}
	entry := elem.Value.(*cacheEntry)
	if now.Before(entry.expiresAt) {
		t.lru.MoveToFront(elem)
		return entry.resp, nil
	}
	if t.staleTTL > 0 && now.Before(entry.staleUntil) {
		return nil, entry.resp
	}
	t.lru.Remove(elem)
	delete(t.entries, key)
	return nil, nil
}

func (t *Transport) putCached(key string, resp *bufferedResponse, now time.Time) {
	if t.cacheTTL <= 0 || resp == nil || resp.statusCode != http.StatusOK {
		return
	}
	if int64(len(resp.body)) > t.maxBodyBytes {
		return
	}

	expiresAt := now.Add(t.cacheTTL)
	staleUntil := expiresAt.Add(t.staleTTL)

	t.mu.Lock()
	defer t.mu.Unlock()

	if elem, ok := t.entries[key]; ok {
		entry := elem.Value.(*cacheEntry)
		entry.resp = resp
		entry.expiresAt = expiresAt
		entry.staleUntil = staleUntil
		t.lru.MoveToFront(elem)
		return
	}

	entry := &cacheEntry{
		key:        key,
		resp:       resp,
		expiresAt:  expiresAt,
		staleUntil: staleUntil,
	}
	t.entries[key] = t.lru.PushFront(entry)

	for t.lru.Len() > t.maxEntries {
		oldest := t.lru.Back()
		if oldest == nil {
			break
		}
		t.lru.Remove(oldest)
		delete(t.entries, oldest.Value.(*cacheEntry).key)
	}
}

func (t *Transport) inCooldown(now time.Time) bool {
	t.cooldownMu.Lock()
	defer t.cooldownMu.Unlock()
	return now.Before(t.cooldownUntil)
}

func (t *Transport) recordRateLimit(now time.Time, retryAfter string) {
	duration := parseRetryAfter(retryAfter, now, t.rateLimitCooldown)
	until := now.Add(duration)

	t.cooldownMu.Lock()
	defer t.cooldownMu.Unlock()
	if until.After(t.cooldownUntil) {
		t.cooldownUntil = until
	}
}

func parseRetryAfter(raw string, now time.Time, fallback time.Duration) time.Duration {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return fallback
	}
	if secs, err := strconv.Atoi(raw); err == nil {
		return clampDuration(time.Duration(secs)*time.Second, minRateLimitCooldown, maxRateLimitCooldown)
	}
	if when, err := http.ParseTime(raw); err == nil {
		return clampDuration(when.Sub(now), minRateLimitCooldown, maxRateLimitCooldown)
	}
	return fallback
}

func clampDuration(d, minD, maxD time.Duration) time.Duration {
	if d < minD {
		return minD
	}
	if d > maxD {
		return maxD
	}
	return d
}

func shouldFallback(resp *bufferedResponse, err error) bool {
	if err != nil {
		return true
	}
	return resp.statusCode == http.StatusTooManyRequests || resp.statusCode >= http.StatusInternalServerError
}

func fallbackReason(resp *bufferedResponse, err error) string {
	if err != nil {
		return err.Error()
	}
	return fmt.Sprintf("HTTP %d", resp.statusCode)
}

func rewriteRequestTarget(req *http.Request, target *url.URL) *http.Request {
	cloned := req.Clone(req.Context())
	u := *req.URL
	u.Scheme = target.Scheme
	u.Host = target.Host
	if target.Path != "" && target.Path != "/" {
		u.Path = path.Join(target.Path, req.URL.Path)
		u.RawPath = ""
	}
	cloned.URL = &u
	cloned.Host = target.Host
	return cloned
}

func parseBaseURL(raw string) *url.URL {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return nil
	}
	return u
}

func sameOrigin(a, b *url.URL) bool {
	if a == nil || b == nil {
		return false
	}
	return strings.EqualFold(a.Scheme, b.Scheme) && strings.EqualFold(a.Host, b.Host)
}

func isLocalHost(host string) bool {
	h := strings.ToLower(host)
	if h == "localhost" || strings.HasSuffix(h, ".localhost") {
		return true
	}
	if addr, err := netip.ParseAddr(h); err == nil {
		return addr.Unmap().IsLoopback()
	}
	return false
}
