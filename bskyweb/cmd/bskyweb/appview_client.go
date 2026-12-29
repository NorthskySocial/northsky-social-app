package main

import (
	"net/url"
	"os"

	"github.com/bluesky-social/indigo/util/cliutil"
	"github.com/bluesky-social/indigo/xrpc"
	"github.com/bluesky-social/social-app/bskyweb/appview"
	"github.com/bluesky-social/social-app/bskyweb/brand"
	"github.com/urfave/cli/v2"
)

// newAppviewClient returns an unauthenticated AppView client that caches GET
// responses, coalesces concurrent hits, and fails over on 429/5xx. Each client
// has its own cache and rate-limit cooldown.
func newAppviewClient(cctx *cli.Context, host string) *xrpc.Client {
	_, fallbackEnvSet := os.LookupEnv("ATP_FALLBACK_APPVIEW_HOST")
	fallbackHost := appview.ResolveFallbackHost(
		host,
		cctx.String("fallback-appview-host"),
		cctx.IsSet("fallback-appview-host") || fallbackEnvSet,
	)
	client := cliutil.NewHttpClient()
	client.Transport = appview.NewTransport(appview.Options{
		Base:         client.Transport,
		FallbackHost: fallbackHost,
		CacheTTL:     cctx.Duration("appview-cache-ttl"),
		OnFallback: func(reason string, target *url.URL) {
			log.Warnf("appview request failed (%s) for %s; falling back to %s", reason, host, target.Host)
		},
	})
	return &xrpc.Client{Client: client, Host: host, UserAgent: &brand.UserAgent}
}

// previewClient returns the AppView client for the metadata rendered into post,
// profile, feed, and starter pack pages, which link previews are built from.
// It is the shared client unless a dedicated preview AppView is configured.
func (srv *Server) previewClient() *xrpc.Client {
	if srv.previewXrpcc != nil {
		return srv.previewXrpcc
	}
	return srv.xrpcc
}
