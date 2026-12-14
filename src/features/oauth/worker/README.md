# OAuth assertion Worker

For operators deploying the web app's OAuth sign-in. The Worker signs the
`private_key_jwt` client assertion that the confidential web client
(`https://northsky.app`) presents to the authorization server. The browser
never holds the private key.

## What it does

`POST` a JSON body `{iss, sub, aud}`; the Worker answers `{jws}`, an ES256 JWT.

- It signs only when `iss` and `sub` both equal `CLIENT_ID`, and `aud` is a
  plain `https` origin (no path, query, fragment or userinfo).
- It builds the header (`alg`, `kid`, `typ`) and the claims (`iss`, `sub`,
  `aud`, `jti`, `iat`, `exp`) itself, from its own clock. Anything else in the
  request body is ignored.
- It is stateless and has no storage bindings. It does not read the request
  path or its own hostname, so any route or custom domain works.
- It answers 500, and signs nothing, when `CLIENT_ID`, `ALLOWED_ORIGIN` or the
  secret is missing or invalid. No setting has a fallback value.

The `Origin` check is defense in depth, not authentication: any non-browser
client can send an `Origin` header. What binds a login to this client is PKCE,
the pinned redirect URI and DPoP at the authorization server.

## Settings

| Setting             | Kind   | Value                                                  |
| ------------------- | ------ | ------------------------------------------------------ |
| `CLIENT_ID`         | var    | `https://northsky.app/oauth-client-metadata.json`      |
| `ALLOWED_ORIGIN`    | var    | `https://northsky.app`                                 |
| `OAUTH_PRIVATE_JWK` | secret | the private ES256 JWK (JSON, with `kid`), see below    |

The two vars are public and committed in `wrangler.json`. They are the same
values as `OAUTH_CLIENT_ID` and `OAUTH_ORIGIN` in `../config.ts`; a test checks
that they agree.

## Deploy

From this directory, with Wrangler installed (it is not a dependency of the
app):

```sh
wrangler secret put OAUTH_PRIVATE_JWK   # paste the private JWK as one line
wrangler deploy
```

Attach a hostname to the Worker in Cloudflare (custom domain or route). The
hostname is not in this repository. Give the resulting URL to the web app by
setting `OAUTH_ASSERTION_URL` on the `bskyweb` deployment and restarting it;
`bskyweb` hands it to the browser at page load (see `../README.md`). Moving the
Worker is a change of that one variable, not a rebuild.

## Key

`../scripts/generate-keypair.mjs` generates the ES256 (P-256) key pair on a
trusted machine, never in a shared transcript or CI log. The public half (one
key with a `kid`, no private `d` member) is written to `../public-jwks.json`
and becomes the `jwks` of the client metadata. The private JWK is printed once
to stdout: redirect it to a file outside the repository, then put it only into
the Worker secret and the organisation's vault. The key committed today is a
test key (its `kid` starts with `test-`).

Rotation is described in `../README.md` ("Rotating the key"). The Worker holds
a single key, so a rotation signs existing sessions out.

## Local development

Copy `.dev.vars.example` to `.dev.vars` (ignored by git), fill in a throwaway
key, and run `wrangler dev`.

## Smoke test

Replace `<worker-url>` with the deployed URL:

```sh
curl -s -X POST <worker-url> \
  -H 'Origin: https://northsky.app' -H 'content-type: application/json' \
  -d '{"iss":"https://northsky.app/oauth-client-metadata.json","sub":"https://northsky.app/oauth-client-metadata.json","aud":"https://northsky.social"}'
```

Expect `{"jws":"…"}`. The same call with another `iss` answers 400, and with
another `Origin` answers 403.
