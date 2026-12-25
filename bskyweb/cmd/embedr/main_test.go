package main

import (
	"os"
	"testing"

	"github.com/urfave/cli/v2"
)

func TestAppViewHostPrecedence(t *testing.T) {
	const (
		sharedHost = "https://shared.example"
		embedHost  = "https://embed.example"
		flagHost   = "https://flag.example"
	)
	for _, key := range []string{"ATP_EMBED_APPVIEW_HOST", "ATP_APPVIEW_HOST"} {
		t.Setenv(key, "")
		if err := os.Unsetenv(key); err != nil {
			t.Fatal(err)
		}
	}

	tests := []struct {
		name   string
		env    map[string]string
		args   []string
		expect string
	}{
		{name: "default", expect: "https://public.api.bsky.app"},
		{
			name:   "shared environment fallback",
			env:    map[string]string{"ATP_APPVIEW_HOST": sharedHost},
			expect: sharedHost,
		},
		{
			name:   "embed environment override",
			env:    map[string]string{"ATP_EMBED_APPVIEW_HOST": embedHost, "ATP_APPVIEW_HOST": sharedHost},
			expect: embedHost,
		},
		{
			name:   "explicit flag override",
			env:    map[string]string{"ATP_EMBED_APPVIEW_HOST": embedHost, "ATP_APPVIEW_HOST": sharedHost},
			args:   []string{"--appview-host", flagHost},
			expect: flagHost,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			for key, value := range tc.env {
				t.Setenv(key, value)
			}

			app := newApp()
			var host string
			app.Command("serve").Action = func(ctx *cli.Context) error {
				host = ctx.String("appview-host")
				return nil
			}
			if err := app.Run(append([]string{"embedr", "serve"}, tc.args...)); err != nil {
				t.Fatal(err)
			}
			if host != tc.expect {
				t.Errorf("appview-host = %q, want %q", host, tc.expect)
			}
		})
	}
}
