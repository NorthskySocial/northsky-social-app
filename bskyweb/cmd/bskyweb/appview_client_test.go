package main

import (
	"context"
	"encoding/json"
	"flag"
	"io"
	"net/http"
	"net/http/httptest"
	"path"
	"slices"
	"testing"

	"github.com/bluesky-social/indigo/xrpc"
	"github.com/labstack/echo/v4"
	"github.com/urfave/cli/v2"
)

// Without an explicit UserAgent, indigo sends "indigo/<revision>".
func TestAppviewClientSendsNorthskyUserAgent(t *testing.T) {
	var got string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.UserAgent()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{}`))
	}))
	defer server.Close()

	client := newAppviewClient(cli.NewContext(nil, flag.NewFlagSet("test", flag.ContinueOnError), nil), server.URL)
	var out map[string]any
	if err := client.LexDo(context.Background(), xrpc.Query, "", "app.bsky.actor.getProfile", nil, nil, &out); err != nil {
		t.Fatal(err)
	}
	if want := "Northsky Social Embed Service"; got != want {
		t.Errorf("User-Agent = %q, want %q", got, want)
	}
}

type discardRenderer struct{}

func (discardRenderer) Render(io.Writer, string, any, echo.Context) error { return nil }

// recordingAppview serves just enough for each handler to reach its last
// AppView call, and records the methods requested.
func recordingAppview(t *testing.T) (*xrpc.Client, *[]string) {
	t.Helper()
	// A reply whose parents are missing makes WebPost look up the thread root.
	rootRef := map[string]any{
		"uri": "at://did:plc:root/app.bsky.feed.post/root",
		"cid": "bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
	}
	reply := postViewJSON("at://did:plc:alice/app.bsky.feed.post/abc", "did:plc:alice", "alice.test", map[string]any{
		"$type": "app.bsky.feed.post", "text": "hi", "createdAt": "2026-10-01T00:00:00.000Z",
		"reply": map[string]any{"root": rootRef, "parent": rootRef},
	}, 0)
	responses := map[string]any{
		"app.bsky.actor.getProfile":   map[string]any{"did": "did:plc:alice", "handle": "alice.test"},
		"app.bsky.feed.getAuthorFeed": map[string]any{"feed": []any{}},
		"app.bsky.feed.getPosts":      map[string]any{"posts": []any{}},
		"app.bsky.feed.getPostThread": map[string]any{
			"thread": map[string]any{"$type": "app.bsky.feed.defs#threadViewPost", "post": reply},
		},
	}

	calls := &[]string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method := path.Base(r.URL.Path)
		*calls = append(*calls, method)
		response, ok := responses[method]
		if !ok {
			http.Error(w, "{}", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(response); err != nil {
			t.Errorf("encode: %v", err)
		}
	}))
	t.Cleanup(server.Close)
	return &xrpc.Client{Client: server.Client(), Host: server.URL}, calls
}

func TestPreviewAppviewScope(t *testing.T) {
	tests := []struct {
		path    string
		calls   []string
		preview bool
	}{
		{"/profile/alice.test/post/abc", []string{"app.bsky.feed.getPostThread", "app.bsky.feed.getPosts"}, true},
		{"/profile/alice.test", []string{"app.bsky.actor.getProfile", "app.bsky.feed.getAuthorFeed"}, true},
		{"/profile/alice.test/feed/abc", []string{"app.bsky.actor.getProfile", "app.bsky.feed.getFeedGenerator"}, true},
		{"/starter-pack/alice.test/abc", []string{"app.bsky.graph.getStarterPack"}, true},
		{"/profile/alice.test/rss", []string{"app.bsky.actor.getProfile"}, false},
		{"/profile/did:plc:alice/rss", []string{"app.bsky.actor.getProfile", "app.bsky.feed.getAuthorFeed"}, false},
	}
	for _, configured := range []bool{true, false} {
		for _, tc := range tests {
			name := "preview host unset"
			if configured {
				name = "preview host set"
			}
			t.Run(name+tc.path, func(t *testing.T) {
				shared, sharedCalls := recordingAppview(t)
				preview, previewCalls := recordingAppview(t)
				srv := &Server{xrpcc: shared, cfg: &Config{}}
				if configured {
					srv.previewXrpcc = preview
				}

				e := echo.New()
				e.Renderer = discardRenderer{}
				e.GET("/profile/:handleOrDID/post/:rkey", srv.WebPost)
				e.GET("/profile/:handleOrDID", srv.WebProfile)
				e.GET("/profile/:handleOrDID/feed/:rkey", srv.WebFeed)
				e.GET("/starter-pack/:handleOrDID/:rkey", srv.WebStarterPack)
				e.GET("/profile/:ident/rss", srv.WebProfileRSS)
				e.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, tc.path, nil))

				wantShared, wantPreview := tc.calls, []string(nil)
				if configured && tc.preview {
					wantShared, wantPreview = nil, tc.calls
				}
				if !slices.Equal(*sharedCalls, wantShared) {
					t.Errorf("shared AppView calls = %v, want %v", *sharedCalls, wantShared)
				}
				if !slices.Equal(*previewCalls, wantPreview) {
					t.Errorf("preview AppView calls = %v, want %v", *previewCalls, wantPreview)
				}
			})
		}
	}
}
