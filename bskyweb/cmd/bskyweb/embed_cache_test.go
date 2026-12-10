package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/bluesky-social/indigo/xrpc"
	"github.com/bluesky-social/social-app/bskyweb"
	"github.com/bluesky-social/social-app/bskyweb/appview"
	"github.com/flosch/pongo2/v6"
	"github.com/labstack/echo/v4"
)

// embedTestLoader supplies stub generated fragments so handler tests run even
// without a full Metro web build.
type embedTestLoader struct {
	pongo2.TemplateLoader
}

func (l embedTestLoader) Get(path string) (io.Reader, error) {
	switch path {
	case "templates/scripts.html":
		return strings.NewReader(`<script defer src="/app.js"></script>`), nil
	case "templates/fonts.html":
		return strings.NewReader(``), nil
	}
	return l.TemplateLoader.Get(path)
}

func newEmbedTestServer(t *testing.T, xrpcc *xrpc.Client) (*echo.Echo, *Server) {
	t.Helper()
	e := echo.New()
	e.HideBanner = true
	renderer := NewRenderer("templates/", &bskyweb.TemplateFS, false)
	renderer.TemplateSet = pongo2.NewSet("embed-test", embedTestLoader{
		TemplateLoader: NewRendererLoader("templates/", &bskyweb.TemplateFS),
	})
	applyBrandGlobals(renderer.TemplateSet.Globals)
	e.Renderer = renderer

	srv := &Server{
		echo:  e,
		xrpcc: xrpcc,
		cfg:   &Config{},
	}
	e.GET("/profile/:handleOrDID/post/:rkey", srv.WebPost)
	e.GET("/profile/:handleOrDID", srv.WebProfile)
	e.GET("/profile/:ident/rss", srv.WebProfileRSS)
	e.GET("/settings", srv.WebGenericNoindex)
	return e, srv
}

func TestWebPostCacheHeaders(t *testing.T) {
	post := postViewJSON(
		"at://did:plc:alice/app.bsky.feed.post/post123",
		"did:plc:alice", "alice.northsky.social",
		map[string]any{"$type": "app.bsky.feed.post", "text": "hello northsky", "createdAt": "2026-10-01T00:00:00.000Z"},
		0,
	)

	t.Run("public post serves public embed cache headers", func(t *testing.T) {
		av := appviewWithThread(t, map[string]any{
			"$type": "app.bsky.feed.defs#threadViewPost",
			"post":  post,
		})
		defer av.Close()

		e, _ := newEmbedTestServer(t, &xrpc.Client{Client: av.Client(), Host: av.URL})
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/profile/alice.northsky.social/post/post123", nil))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if got := rec.Header().Get(echo.HeaderCacheControl); got != embedCacheControl {
			t.Fatalf("Cache-Control = %q, want %q", got, embedCacheControl)
		}
		if !strings.Contains(rec.Body.String(), "hello northsky") {
			t.Fatalf("expected post text in OG metadata")
		}
	})

	t.Run("auth-required post stays no-cache", func(t *testing.T) {
		privatePost := postViewJSON(
			"at://did:plc:alice/app.bsky.feed.post/post123",
			"did:plc:alice", "alice.northsky.social",
			map[string]any{"$type": "app.bsky.feed.post", "text": "secret", "createdAt": "2026-10-01T00:00:00.000Z"},
			0,
		)
		privatePost["author"] = map[string]any{
			"did":    "did:plc:alice",
			"handle": "alice.northsky.social",
			"labels": []map[string]any{{"src": "did:plc:alice", "val": "!no-unauthenticated"}},
		}
		av := appviewWithThread(t, map[string]any{
			"$type": "app.bsky.feed.defs#threadViewPost",
			"post":  privatePost,
		})
		defer av.Close()

		e, _ := newEmbedTestServer(t, &xrpc.Client{Client: av.Client(), Host: av.URL})
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/profile/alice.northsky.social/post/post123", nil))

		if got := rec.Header().Get(echo.HeaderCacheControl); got != "no-cache" {
			t.Fatalf("auth-required Cache-Control = %q, want no-cache", got)
		}
	})

	t.Run("failed appview fetch stays no-cache", func(t *testing.T) {
		av := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte("Too Many Requests"))
		}))
		defer av.Close()

		e, _ := newEmbedTestServer(t, &xrpc.Client{Client: av.Client(), Host: av.URL})
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/profile/alice.northsky.social/post/post123", nil))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if got := rec.Header().Get(echo.HeaderCacheControl); got != "no-cache" {
			t.Fatalf("failed fetch Cache-Control = %q, want no-cache", got)
		}
	})

	t.Run("rate-limited primary fails over to fallback and serves embed metadata", func(t *testing.T) {
		primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte("Too Many Requests"))
		}))
		defer primary.Close()

		fallback := appviewWithThread(t, map[string]any{
			"$type": "app.bsky.feed.defs#threadViewPost",
			"post":  post,
		})
		defer fallback.Close()

		httpClient := &http.Client{
			Transport: appview.NewTransport(appview.Options{
				Base:         primary.Client().Transport,
				FallbackHost: fallback.URL,
				CacheTTL:     time.Minute,
			}),
		}
		e, _ := newEmbedTestServer(t, &xrpc.Client{Client: httpClient, Host: primary.URL})
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/profile/alice.northsky.social/post/post123", nil))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if got := rec.Header().Get(echo.HeaderCacheControl); got != embedCacheControl {
			t.Fatalf("Cache-Control = %q, want %q", got, embedCacheControl)
		}
		body := rec.Body.String()
		if !strings.Contains(body, `og:description" content="hello northsky"`) {
			t.Fatalf("expected post OG description after failover, got:\n%s", body)
		}
	})
}

func TestWebProfileAndRSSCacheHeaders(t *testing.T) {
	av := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/xrpc/app.bsky.actor.getProfile":
			actor := r.URL.Query().Get("actor")
			if actor == "missing.test" {
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte("Too Many Requests"))
				return
			}
			labels := []map[string]any{}
			if actor == "private.test" {
				labels = append(labels, map[string]any{"src": "did:plc:priv", "val": "!no-unauthenticated"})
			}
			did := "did:plc:alice"
			if actor == "private.test" {
				did = "did:plc:priv"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"did":         did,
				"handle":      actor,
				"displayName": "Test User",
				"description": "hello bio",
				"labels":      labels,
			})
		case "/xrpc/app.bsky.feed.getAuthorFeed":
			_ = json.NewEncoder(w).Encode(map[string]any{"feed": []any{}})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer av.Close()

	e, _ := newEmbedTestServer(t, &xrpc.Client{Client: av.Client(), Host: av.URL})

	// Public profile -> embedCacheControl
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/profile/alice.test", nil))
	if got := rec.Header().Get(echo.HeaderCacheControl); got != embedCacheControl {
		t.Fatalf("public profile Cache-Control = %q, want %q", got, embedCacheControl)
	}

	// Auth-required profile -> no-cache
	recPriv := httptest.NewRecorder()
	e.ServeHTTP(recPriv, httptest.NewRequest(http.MethodGet, "/profile/private.test", nil))
	if got := recPriv.Header().Get(echo.HeaderCacheControl); got != "no-cache" {
		t.Fatalf("private profile Cache-Control = %q, want no-cache", got)
	}

	// Failed profile fetch -> no-cache
	recFail := httptest.NewRecorder()
	e.ServeHTTP(recFail, httptest.NewRequest(http.MethodGet, "/profile/missing.test", nil))
	if got := recFail.Header().Get(echo.HeaderCacheControl); got != "no-cache" {
		t.Fatalf("failed profile Cache-Control = %q, want no-cache", got)
	}

	// Public RSS -> embedCacheControl
	recRSS := httptest.NewRecorder()
	e.ServeHTTP(recRSS, httptest.NewRequest(http.MethodGet, "/profile/did:plc:alice/rss", nil))
	if recRSS.Code != http.StatusOK {
		t.Fatalf("RSS status = %d, want 200", recRSS.Code)
	}
	if got := recRSS.Header().Get(echo.HeaderCacheControl); got != embedCacheControl {
		t.Fatalf("RSS Cache-Control = %q, want %q", got, embedCacheControl)
	}

	// Generic SPA route stays no-cache
	recGeneric := httptest.NewRecorder()
	e.ServeHTTP(recGeneric, httptest.NewRequest(http.MethodGet, "/settings", nil))
	if got := recGeneric.Header().Get(echo.HeaderCacheControl); got != "no-cache" {
		t.Fatalf("generic page Cache-Control = %q, want no-cache", got)
	}
}

type failingRenderer struct{}

func (failingRenderer) Render(io.Writer, string, any, echo.Context) error {
	return errors.New("template fragment unavailable")
}

func TestErrorHandlerResetsEmbedCacheControl(t *testing.T) {
	post := postViewJSON(
		"at://did:plc:alice/app.bsky.feed.post/post123",
		"did:plc:alice", "alice.northsky.social",
		map[string]any{"$type": "app.bsky.feed.post", "text": "hello northsky", "createdAt": "2026-10-01T00:00:00.000Z"},
		0,
	)
	av := appviewWithThread(t, map[string]any{
		"$type": "app.bsky.feed.defs#threadViewPost",
		"post":  post,
	})
	defer av.Close()

	e := echo.New()
	e.HideBanner = true
	e.Renderer = failingRenderer{}
	srv := &Server{
		echo:  e,
		xrpcc: &xrpc.Client{Client: av.Client(), Host: av.URL},
		cfg:   &Config{},
	}
	e.HTTPErrorHandler = srv.errorHandler
	e.GET("/profile/:handleOrDID/post/:rkey", srv.WebPost)

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/profile/alice.northsky.social/post/post123", nil))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if got := rec.Header().Get(echo.HeaderCacheControl); got != "no-cache" {
		t.Fatalf("error response Cache-Control = %q, want no-cache", got)
	}
}
