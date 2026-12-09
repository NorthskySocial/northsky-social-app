package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/bluesky-social/indigo/xrpc"
	"github.com/bluesky-social/social-app/bskyweb/appview"
	"github.com/labstack/echo/v4"
)

func TestWebOEmbedCacheHeadersAndFailover(t *testing.T) {
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte("Too Many Requests"))
	}))
	defer primary.Close()

	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"thread": map[string]any{
				"$type": "app.bsky.feed.defs#threadViewPost",
				"post": map[string]any{
					"uri": "at://did:plc:alice/app.bsky.feed.post/post123",
					"cid": "bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
					"author": map[string]any{
						"did":         "did:plc:alice",
						"handle":      "alice.northsky.social",
						"displayName": "Alice",
					},
					"record": map[string]any{
						"$type":     "app.bsky.feed.post",
						"text":      "hello from fallback",
						"createdAt": "2026-10-01T00:00:00.000Z",
					},
					"indexedAt": "2026-10-01T00:00:00.000Z",
				},
			},
		})
	}))
	defer fallback.Close()

	httpClient := &http.Client{
		Transport: appview.NewTransport(appview.Options{
			Base:         primary.Client().Transport,
			FallbackHost: fallback.URL,
			CacheTTL:     time.Minute,
		}),
	}
	e := echo.New()
	srv := &Server{
		echo:  e,
		xrpcc: &xrpc.Client{Client: httpClient, Host: primary.URL},
	}
	e.GET("/oembed", srv.WebOEmbed)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/oembed?format=json&url=at://did:plc:alice/app.bsky.feed.post/post123", nil)
	e.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body = %s", rec.Code, rec.Body.String())
	}
	wantCC := "public, max-age=300, s-maxage=300, stale-while-revalidate=600"
	if got := rec.Header().Get(echo.HeaderCacheControl); got != wantCC {
		t.Fatalf("Cache-Control = %q, want %q", got, wantCC)
	}

	// Error response must not carry public Cache-Control.
	recBad := httptest.NewRecorder()
	e.ServeHTTP(recBad, httptest.NewRequest(http.MethodGet, "/oembed?format=json&url=not-a-url", nil))
	if recBad.Code != http.StatusBadRequest {
		t.Fatalf("bad url status = %d, want 400", recBad.Code)
	}
	if got := recBad.Header().Get(echo.HeaderCacheControl); got != "" {
		t.Fatalf("bad url should not set Cache-Control, got %q", got)
	}
}
