package main

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/bluesky-social/social-app/bskyweb"
	"github.com/flosch/pongo2/v6"
	"github.com/labstack/echo/v4"
)

func TestSanitizeAssertionURL(t *testing.T) {
	const ok = "https://oauth.example/sign"
	if got := sanitizeAssertionURL(ok); got != ok {
		t.Errorf("sanitizeAssertionURL(%q) = %q, want it kept", ok, got)
	}
	for _, raw := range []string{
		"http://oauth.example/sign",
		"javascript:alert(1)",
		"https://user:pass@oauth.example/sign",
		"https://oauth.example/sign#frag",
		"/relative/path",
		"::not a url::",
		"",
	} {
		if got := sanitizeAssertionURL(raw); got != "" {
			t.Errorf("sanitizeAssertionURL(%q) = %q, want it dropped", raw, got)
		}
	}
}

func TestOAuthClientConfigLiteral(t *testing.T) {
	if got := oauthClientConfigLiteral(""); got != "" {
		t.Errorf("an empty URL must give an empty literal, got %q", got)
	}
	got := oauthClientConfigLiteral("https://oauth.example/</script><b>&x")
	if strings.ContainsAny(got, "<>&") {
		t.Errorf("literal must not contain raw <, > or &: %s", got)
	}
	if !strings.HasPrefix(got, `{"assertionUrl":"https://oauth.example/`) {
		t.Errorf("unexpected literal: %s", got)
	}
}

func TestRenderBase_OAuthConfig(t *testing.T) {
	url := "https://oauth.example/sign"
	html := renderTemplate(t, "base.html", pongo2.Context{
		"oauthConfig": oauthClientConfigLiteral(url),
	})
	want := `window.__NORTHSKY_OAUTH__ = {"assertionUrl":"https://oauth.example/sign"}`
	if !strings.Contains(html, want) {
		t.Errorf("expected %q in the rendered page", want)
	}

	html = renderTemplate(t, "base.html", pongo2.Context{})
	if strings.Contains(html, "__NORTHSKY_OAUTH__") {
		t.Errorf("a page without the config must not mention it")
	}
}

func TestOAuthMetadataServedFromStaticFS(t *testing.T) {
	staticRoot, err := fs.Sub(bskyweb.StaticFS, "static")
	if err != nil {
		t.Fatal(err)
	}
	e := echo.New()
	e.GET("/oauth-client-metadata.json", oauthMetadataHandler(staticRoot))

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/oauth-client-metadata.json", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "public, max-age=300" {
		t.Errorf("Cache-Control = %q", cc)
	}
	var doc struct {
		ClientID string `json:"client_id"`
		Jwks     struct {
			Keys []map[string]any `json:"keys"`
		} `json:"jwks"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("body is not JSON: %v", err)
	}
	if doc.ClientID != "https://northsky.app/oauth-client-metadata.json" {
		t.Errorf("client_id = %q", doc.ClientID)
	}
	if len(doc.Jwks.Keys) == 0 {
		t.Fatal("no keys in the served document")
	}
	for _, key := range doc.Jwks.Keys {
		if _, private := key["d"]; private {
			t.Error("the served document must not contain a private key")
		}
	}
}

// The browser reads window.__NORTHSKY_OAUTH__ while the app starts, so the
// config must be in the page before the app scripts, or production would
// treat OAuth as unavailable and ignore a callback. The scripts come from the
// generated scripts.html, whose content differs per build, so the order is
// checked against the include in the template source.
func TestRenderBase_OAuthConfigBeforeAppScripts(t *testing.T) {
	source, err := bskyweb.TemplateFS.ReadFile("templates/base.html")
	if err != nil {
		t.Fatalf("read base.html: %v", err)
	}
	config := strings.Index(string(source), "__NORTHSKY_OAUTH__")
	scripts := strings.Index(string(source), `{% include "scripts.html" %}`)
	if config < 0 || scripts < 0 {
		t.Fatalf("config at %d, scripts include at %d", config, scripts)
	}
	if config > scripts {
		t.Errorf("the OAuth config (%d) must precede the scripts include (%d)", config, scripts)
	}

	html := renderTemplate(t, "base.html", pongo2.Context{
		"oauthConfig": oauthClientConfigLiteral("https://oauth.example/sign"),
	})
	if !strings.Contains(html, "window.__NORTHSKY_OAUTH__ = ") {
		t.Error("the rendered page does not carry the OAuth config")
	}
}

func TestSkipsBasicAuthOnlyForClientMetadata(t *testing.T) {
	e := echo.New()
	for path, want := range map[string]bool{
		"/oauth-client-metadata.json":       true,
		"/oauth-client-metadata.json/extra": false,
		"/oauth-client-metadata.jsonx":      false,
		"/":                                 false,
		"/profile/alice.test":               false,
	} {
		c := e.NewContext(httptest.NewRequest(http.MethodGet, path, nil), httptest.NewRecorder())
		if got := skipsBasicAuth(c); got != want {
			t.Errorf("skipsBasicAuth(%q) = %v, want %v", path, got, want)
		}
	}
}
