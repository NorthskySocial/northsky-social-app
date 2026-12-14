package main

import (
	"encoding/json"
	"io/fs"
	"log/slog"
	"net/url"

	"github.com/labstack/echo/v4"
)

// sanitizeAssertionURL accepts an https URL with a host and without userinfo or
// a fragment, and drops anything else. A bad value must not stop the service,
// so it is logged (without the value) and discarded; the web app then shows the
// password form only. The https rule also keeps a javascript: URL out of the
// page.
func sanitizeAssertionURL(raw string) string {
	if raw == "" {
		return ""
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" ||
		parsed.User != nil || parsed.Fragment != "" {
		slog.Warn("ignoring an invalid OAUTH_ASSERTION_URL; it must be an https URL without credentials or a fragment")
		return ""
	}
	return raw
}

// oauthClientConfigLiteral builds the OAuth runtime config that the web app
// reads from the page, as a JavaScript object literal. Go's encoder escapes <,
// > and & (and the line separators), so the literal cannot close the script
// element. An empty URL gives an empty literal, which renders nothing.
func oauthClientConfigLiteral(assertionURL string) string {
	if assertionURL == "" {
		return ""
	}
	encoded, err := json.Marshal(map[string]string{"assertionUrl": assertionURL})
	if err != nil {
		slog.Error("could not encode the OAuth config", "err", err)
		return ""
	}
	return string(encoded)
}

// oauthMetadataPath is the client_id URL path of the OAuth client metadata.
const oauthMetadataPath = "/oauth-client-metadata.json"

// skipsBasicAuth reports whether a request is exempt from the password gate:
// only the exact client metadata path.
func skipsBasicAuth(c echo.Context) bool {
	return c.Request().URL.Path == oauthMetadataPath
}

// oauthMetadataHandler serves the OAuth client metadata document. The
// authorization server fetches it as the client_id, so it must be reachable
// without any other route in front of it. It is generated from the app's
// config and committed under static/ (see src/features/oauth/README.md).
func oauthMetadataHandler(staticRoot fs.FS) echo.HandlerFunc {
	serve := echo.StaticFileHandler("oauth-client-metadata.json", staticRoot)
	return func(c echo.Context) error {
		c.Response().Header().Set(echo.HeaderCacheControl, "public, max-age=300")
		return serve(c)
	}
}
