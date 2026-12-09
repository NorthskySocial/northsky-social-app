package appview

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestResolveFallbackHost(t *testing.T) {
	tests := []struct {
		name       string
		primary    string
		configured string
		explicit   bool
		want       string
	}{
		{
			name:    "non-local primary defaults to public bsky appview",
			primary: "https://api.blacksky.community",
			want:    DefaultFallbackHost,
		},
		{
			name:    "primary already default fallback skips duplicate",
			primary: "https://public.api.bsky.app",
			want:    "",
		},
		{
			name:    "localhost primary stays local by default",
			primary: "http://localhost:2584",
			want:    "",
		},
		{
			name:    "loopback ip primary stays local by default",
			primary: "http://127.0.0.1:2584",
			want:    "",
		},
		{
			name:    "other 127.0.0.0/8 loopback ip stays local by default",
			primary: "http://127.0.0.2:2584",
			want:    "",
		},
		{
			name:    "ipv6 loopback stays local by default",
			primary: "http://[::1]:2584",
			want:    "",
		},
		{
			name:    "ipv4-mapped loopback stays local by default",
			primary: "http://[::ffff:127.0.0.1]:2584",
			want:    "",
		},
		{
			name:    "subdomain of localhost stays local by default",
			primary: "http://dev.localhost:2584",
			want:    "",
		},
		{
			name:       "explicit none disables fallback",
			primary:    "https://api.blacksky.community",
			configured: "none",
			explicit:   true,
			want:       "",
		},
		{
			name:       "explicit empty disables fallback",
			primary:    "https://api.blacksky.community",
			configured: "",
			explicit:   true,
			want:       "",
		},
		{
			name:       "explicit custom fallback host",
			primary:    "https://api.blacksky.community",
			configured: "https://fallback.example/",
			explicit:   true,
			want:       "https://fallback.example",
		},
		{
			name:       "explicit fallback matching primary is ignored",
			primary:    "https://api.blacksky.community",
			configured: "https://api.blacksky.community/",
			explicit:   true,
			want:       "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := ResolveFallbackHost(tc.primary, tc.configured, tc.explicit)
			if got != tc.want {
				t.Fatalf("ResolveFallbackHost(%q, %q, %v) = %q, want %q",
					tc.primary, tc.configured, tc.explicit, got, tc.want)
			}
		})
	}
}

func TestTransportCachesSuccessfulGET(t *testing.T) {
	var hits atomic.Int32
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/xrpc/missing" {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":"NotFound"}`))
			return
		}
		_, _ = w.Write([]byte(`{"hit":` + strconv.Itoa(int(n)) + `}`))
	}))
	defer primary.Close()

	now := time.Date(2026, 12, 9, 22, 0, 0, 0, time.UTC)
	var clockMu sync.Mutex
	tr := NewTransport(Options{
		Base:     primary.Client().Transport,
		CacheTTL: 60 * time.Second,
		Now: func() time.Time {
			clockMu.Lock()
			defer clockMu.Unlock()
			return now
		},
	})
	client := &http.Client{Transport: tr}

	// First GET hits primary.
	body1 := mustGetBody(t, client, primary.URL+"/xrpc/app.bsky.actor.getProfile?actor=alice")
	if body1 != `{"hit":1}` {
		t.Fatalf("first body = %q, want hit 1", body1)
	}
	// Second GET within TTL comes from cache.
	body2 := mustGetBody(t, client, primary.URL+"/xrpc/app.bsky.actor.getProfile?actor=alice")
	if body2 != `{"hit":1}` {
		t.Fatalf("cached body = %q, want hit 1", body2)
	}
	if got := hits.Load(); got != 1 {
		t.Fatalf("expected 1 upstream hit, got %d", got)
	}

	// Authenticated GET bypasses cache.
	req, _ := http.NewRequest(http.MethodGet, primary.URL+"/xrpc/app.bsky.actor.getProfile?actor=alice", nil)
	req.Header.Set("Authorization", "Bearer secret")
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("authed GET: %v", err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if string(b) != `{"hit":2}` {
		t.Fatalf("authed GET body = %q, want hit 2", string(b))
	}

	// 404 is never cached.
	for i := 0; i < 2; i++ {
		r, err := client.Get(primary.URL + "/xrpc/missing")
		if err != nil {
			t.Fatalf("missing GET: %v", err)
		}
		r.Body.Close()
		if r.StatusCode != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", r.StatusCode)
		}
	}
	if got := hits.Load(); got != 4 {
		t.Fatalf("expected 4 upstream hits (1 cached + 1 authed + 2 uncached 404s), got %d", got)
	}

	// Advance clock past TTL -> refreshes from primary.
	clockMu.Lock()
	now = now.Add(61 * time.Second)
	clockMu.Unlock()

	body3 := mustGetBody(t, client, primary.URL+"/xrpc/app.bsky.actor.getProfile?actor=alice")
	if body3 != `{"hit":5}` {
		t.Fatalf("post-TTL body = %q, want hit 5", body3)
	}
}

func TestTransportSingleflightCoalescesConcurrentRequests(t *testing.T) {
	started := make(chan struct{}, 1)
	release := make(chan struct{})
	var hits atomic.Int32

	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		select {
		case started <- struct{}{}:
		default:
		}
		<-release
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer primary.Close()

	tr := NewTransport(Options{
		Base:     primary.Client().Transport,
		CacheTTL: 60 * time.Second,
	})
	client := &http.Client{Transport: tr}

	// Start a caller that cancels before the upstream finishes; the shared
	// upstream request must still complete for the other callers.
	cancelCtx, cancel := context.WithCancel(context.Background())
	cancelDone := make(chan error, 1)
	go func() {
		req, _ := http.NewRequestWithContext(cancelCtx, http.MethodGet, primary.URL+"/xrpc/post", nil)
		_, err := client.Do(req)
		cancelDone <- err
	}()
	<-started

	const callers = 15
	var wg sync.WaitGroup
	errs := make(chan error, callers)
	for i := 0; i < callers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			resp, err := client.Get(primary.URL + "/xrpc/post")
			if err != nil {
				errs <- err
				return
			}
			defer resp.Body.Close()
			b, err := io.ReadAll(resp.Body)
			if err != nil {
				errs <- err
				return
			}
			if string(b) != `{"ok":true}` {
				errs <- errors.New("unexpected body: " + string(b))
			}
		}()
	}

	// Give the other callers a moment to attach to the singleflight group, then
	// cancel the first caller and release the server.
	time.Sleep(25 * time.Millisecond)
	cancel()
	if err := <-cancelDone; !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled caller err = %v, want context.Canceled", err)
	}
	close(release)
	wg.Wait()
	close(errs)

	for err := range errs {
		t.Fatalf("coalesced caller failed: %v", err)
	}
	if got := hits.Load(); got != 1 {
		t.Fatalf("expected 1 coalesced upstream hit, got %d", got)
	}
}

func TestTransportFallbackOnRateLimitAndCooldown(t *testing.T) {
	var primaryHits atomic.Int32
	var primaryLimited atomic.Bool
	primaryLimited.Store(true)

	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		primaryHits.Add(1)
		if primaryLimited.Load() {
			w.Header().Set("Retry-After", "45")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte("Too Many Requests"))
			return
		}
		_, _ = w.Write([]byte(`{"source":"primary"}`))
	}))
	defer primary.Close()

	var fallbackHits atomic.Int32
	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fallbackHits.Add(1)
		_, _ = w.Write([]byte(`{"source":"fallback","path":"` + r.URL.RequestURI() + `"}`))
	}))
	defer fallback.Close()

	now := time.Date(2026, 12, 9, 22, 0, 0, 0, time.UTC)
	var clockMu sync.Mutex
	var fallbackReasons []string

	tr := NewTransport(Options{
		Base:              primary.Client().Transport,
		FallbackHost:      fallback.URL,
		CacheTTL:          60 * time.Second,
		RateLimitCooldown: 30 * time.Second,
		Now: func() time.Time {
			clockMu.Lock()
			defer clockMu.Unlock()
			return now
		},
		OnFallback: func(reason string, target *url.URL) {
			fallbackReasons = append(fallbackReasons, reason)
		},
	})
	client := &http.Client{Transport: tr}

	// First request hits primary -> 429 -> fails over to fallback.
	got1 := mustGetBody(t, client, primary.URL+"/xrpc/app.bsky.feed.getPostThread?uri=at://a/post/1")
	if !strings.Contains(got1, `"source":"fallback"`) {
		t.Fatalf("got %q, want fallback response", got1)
	}
	if primaryHits.Load() != 1 || fallbackHits.Load() != 1 {
		t.Fatalf("hits primary=%d fallback=%d, want 1/1", primaryHits.Load(), fallbackHits.Load())
	}
	if len(fallbackReasons) != 1 || fallbackReasons[0] != "HTTP 429" {
		t.Fatalf("fallbackReasons = %v, want [HTTP 429]", fallbackReasons)
	}

	// Second request for a different URI during the 45s Retry-After cooldown
	// must bypass primary completely and go straight to fallback.
	clockMu.Lock()
	now = now.Add(20 * time.Second)
	clockMu.Unlock()

	got2 := mustGetBody(t, client, primary.URL+"/xrpc/app.bsky.feed.getPostThread?uri=at://a/post/2")
	if !strings.Contains(got2, `"source":"fallback"`) {
		t.Fatalf("got %q, want fallback response during cooldown", got2)
	}
	if primaryHits.Load() != 1 || fallbackHits.Load() != 2 {
		t.Fatalf("during cooldown expected primary=1 fallback=2, got %d/%d", primaryHits.Load(), fallbackHits.Load())
	}

	// Advance past the 45s Retry-After cooldown and un-throttle primary.
	primaryLimited.Store(false)
	clockMu.Lock()
	now = now.Add(30 * time.Second)
	clockMu.Unlock()

	got3 := mustGetBody(t, client, primary.URL+"/xrpc/app.bsky.feed.getPostThread?uri=at://a/post/3")
	if got3 != `{"source":"primary"}` {
		t.Fatalf("post-cooldown got %q, want primary", got3)
	}
	if primaryHits.Load() != 2 {
		t.Fatalf("expected primary to resume after cooldown, primaryHits=%d", primaryHits.Load())
	}
}

func TestTransportFallbackOnServerErrorAndTransportError(t *testing.T) {
	var fallbackHits atomic.Int32
	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fallbackHits.Add(1)
		_, _ = w.Write([]byte(`{"source":"fallback"}`))
	}))
	defer fallback.Close()

	t.Run("5xx fails over", func(t *testing.T) {
		primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusBadGateway)
		}))
		defer primary.Close()

		client := &http.Client{Transport: NewTransport(Options{
			Base:         primary.Client().Transport,
			FallbackHost: fallback.URL,
			CacheTTL:     0,
		})}
		if got := mustGetBody(t, client, primary.URL+"/xrpc/test"); got != `{"source":"fallback"}` {
			t.Fatalf("got %q, want fallback", got)
		}
	})

	t.Run("transport error fails over", func(t *testing.T) {
		base := roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if req.URL.Host == "broken.invalid" {
				return nil, errors.New("dial tcp: connection refused")
			}
			return http.DefaultTransport.RoundTrip(req)
		})
		client := &http.Client{Transport: NewTransport(Options{
			Base:         base,
			FallbackHost: fallback.URL,
			CacheTTL:     0,
		})}
		if got := mustGetBody(t, client, "http://broken.invalid/xrpc/test"); got != `{"source":"fallback"}` {
			t.Fatalf("got %q, want fallback", got)
		}
	})

	t.Run("404 does not fail over", func(t *testing.T) {
		before := fallbackHits.Load()
		primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":"NotFound"}`))
		}))
		defer primary.Close()

		client := &http.Client{Transport: NewTransport(Options{
			Base:         primary.Client().Transport,
			FallbackHost: fallback.URL,
			CacheTTL:     0,
		})}
		resp, err := client.Get(primary.URL + "/xrpc/missing")
		if err != nil {
			t.Fatalf("GET: %v", err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", resp.StatusCode)
		}
		if fallbackHits.Load() != before {
			t.Fatalf("404 should not trigger fallback")
		}
	})
}

func TestTransportServesStaleWhenAllUpstreamsFail(t *testing.T) {
	var fail atomic.Bool
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fail.Load() {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte("Too Many Requests"))
			return
		}
		_, _ = w.Write([]byte(`{"cached":"yes"}`))
	}))
	defer primary.Close()

	now := time.Date(2026, 12, 9, 22, 0, 0, 0, time.UTC)
	tr := NewTransport(Options{
		Base:     primary.Client().Transport,
		CacheTTL: 30 * time.Second,
		StaleTTL: 5 * time.Minute,
		Now:      func() time.Time { return now },
	})
	client := &http.Client{Transport: tr}

	// Populate cache.
	if got := mustGetBody(t, client, primary.URL+"/xrpc/post"); got != `{"cached":"yes"}` {
		t.Fatalf("initial body = %q", got)
	}

	// Expire fresh TTL, stay inside stale window, and make upstream 429.
	fail.Store(true)
	now = now.Add(45 * time.Second)

	if got := mustGetBody(t, client, primary.URL+"/xrpc/post"); got != `{"cached":"yes"}` {
		t.Fatalf("expected stale body on 429, got %q", got)
	}

	// Advance past stale window -> returns the 429.
	now = now.Add(6 * time.Minute)
	resp, err := client.Get(primary.URL + "/xrpc/post")
	if err != nil {
		t.Fatalf("GET: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("post-stale status = %d, want 429", resp.StatusCode)
	}
}

func TestTransportLRUEnforcesMaxEntries(t *testing.T) {
	var hits atomic.Int32
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		_, _ = w.Write([]byte(r.URL.Path + ":" + strconv.Itoa(int(n))))
	}))
	defer primary.Close()

	client := &http.Client{Transport: NewTransport(Options{
		Base:       primary.Client().Transport,
		CacheTTL:   60 * time.Second,
		MaxEntries: 2,
	})}

	_ = mustGetBody(t, client, primary.URL+"/a") // hit 1; LRU: [a]
	_ = mustGetBody(t, client, primary.URL+"/b") // hit 2; LRU: [b, a]
	_ = mustGetBody(t, client, primary.URL+"/a") // cached; LRU: [a, b]
	_ = mustGetBody(t, client, primary.URL+"/c") // hit 3; evicts b; LRU: [c, a]

	if got := mustGetBody(t, client, primary.URL+"/a"); got != "/a:1" {
		t.Fatalf("/a should still be cached, got %q", got)
	}
	if got := mustGetBody(t, client, primary.URL+"/b"); got != "/b:4" {
		t.Fatalf("/b should have been evicted, got %q", got)
	}
}

func TestTransportSkipsCachingOversizedBody(t *testing.T) {
	var hits atomic.Int32
	big := strings.Repeat("x", 2048)
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_, _ = w.Write([]byte(big))
	}))
	defer primary.Close()

	client := &http.Client{Transport: NewTransport(Options{
		Base:         primary.Client().Transport,
		CacheTTL:     60 * time.Second,
		MaxBodyBytes: 1024,
	})}

	if got := mustGetBody(t, client, primary.URL+"/big"); len(got) != len(big) {
		t.Fatalf("len = %d, want %d", len(got), len(big))
	}
	if got := mustGetBody(t, client, primary.URL+"/big"); len(got) != len(big) {
		t.Fatalf("second len = %d, want %d", len(got), len(big))
	}
	if hits.Load() != 2 {
		t.Fatalf("oversized response should not be cached, hits = %d", hits.Load())
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func mustGetBody(t *testing.T, client *http.Client, target string) string {
	t.Helper()
	resp, err := client.Get(target)
	if err != nil {
		t.Fatalf("GET %s: %v", target, err)
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read %s: %v", target, err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET %s status = %d, body = %q", target, resp.StatusCode, string(b))
	}
	return string(b)
}
