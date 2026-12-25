package main

import (
	_ "github.com/joho/godotenv/autoload"

	"github.com/bluesky-social/social-app/bskyweb/appview" // northsky: AppView cache and fallback
	logging "github.com/ipfs/go-log"
	"github.com/urfave/cli/v2"
)

var log = logging.Logger("embedr")

func init() {
	logging.SetAllLoggers(logging.LevelDebug)
	//logging.SetAllLoggers(logging.LevelWarn)
}

func main() {
	newApp().RunAndExitOnError()
}

func newApp() *cli.App {
	app := cli.App{
		Name:  "embedr",
		Usage: "web server for post embeds",
	}

	app.Commands = []*cli.Command{
		&cli.Command{
			Name:   "serve",
			Usage:  "run the server",
			Action: serve,
			Flags: []cli.Flag{
				&cli.StringFlag{
					Name:    "appview-host",
					Usage:   "scheme, hostname, and port of the AppView",
					Value:   "https://public.api.bsky.app",
					EnvVars: []string{"ATP_EMBED_APPVIEW_HOST", "ATP_APPVIEW_HOST"}, // northsky: allow a dedicated embed AppView
				},
				// northsky: harden oEmbed against AppView rate limits and outages
				&cli.StringFlag{
					Name:     "fallback-appview-host",
					Usage:    "fallback AppView host on 429/5xx/network errors (defaults to https://public.api.bsky.app for non-local primaries; set to 'none' to disable)",
					Required: false,
					Value:    "",
					EnvVars:  []string{"ATP_FALLBACK_APPVIEW_HOST"},
				},
				&cli.DurationFlag{
					Name:     "appview-cache-ttl",
					Usage:    "in-memory cache TTL for unauthenticated AppView GET responses (0 disables caching)",
					Required: false,
					Value:    appview.DefaultCacheTTL,
					EnvVars:  []string{"ATP_APPVIEW_CACHE_TTL"},
				},
				&cli.StringFlag{
					Name:     "http-address",
					Usage:    "Specify the local IP/port to bind to",
					Required: false,
					Value:    ":8100",
					EnvVars:  []string{"HTTP_ADDRESS"},
				},
				&cli.StringFlag{
					Name:     "metrics-address",
					Usage:    "Specify the local IP/port to bind the metrics server to",
					Required: false,
					Value:    ":9090",
					EnvVars:  []string{"METRICS_HTTP_ADDRESS"},
				},
				&cli.BoolFlag{
					Name:     "debug",
					Usage:    "Enable debug mode",
					Value:    false,
					Required: false,
					EnvVars:  []string{"DEBUG"},
				},
			},
		},
	}
	return &app
}
