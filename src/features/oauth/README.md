# OAuth sign-in on web

For developers and operators of the web app. Signing in with OAuth uses
granular scopes and never asks for the account password. Password sign-in and
account creation stay as they were. Native builds are unchanged.

## Status

| Part                                             | State                                                      |
| ------------------------------------------------ | ---------------------------------------------------------- |
| Loopback public client (`127.0.0.1`), local use  | implemented                                                |
| Sessions, account switcher, settings, scope check | implemented                                                |
| Assertion Worker (`worker/`)                     | implemented, not deployed                                  |
| Runtime config from `bskyweb` (`OAUTH_ASSERTION_URL`) | implemented                                           |
| Confidential client on `https://northsky.app`    | implemented; signs through the Worker                      |
| Served client metadata (`/oauth-client-metadata.json`) | implemented; generated and committed                  |

**The committed key is a test key.** Its `kid` starts with `test-`, and its
private half is held outside the repository by whoever generated it. Replace it
with a vault-held key before relying on production sign-in (see "Rotating the
key"). In production, OAuth needs `OAUTH_ASSERTION_URL`; without it the
sign-in screen shows the password form. On loopback it works with no setup.

## Where OAuth runs

`resolveOAuthEnvironment` (in `config.ts`) decides from the page origin:

| Origin                          | Client                                   |
| ------------------------------- | ---------------------------------------- |
| `https://northsky.app`          | confidential (`private_key_jwt`, ES256)  |
| `127.0.0.1`, `[::1]`, `localhost` | public loopback client                 |
| anything else (for example staging) | OAuth unavailable, password form     |

On `localhost` the page redirects itself to `127.0.0.1` at start-up, because the
loopback redirect URI uses the IP and IndexedDB is per origin.

## Runtime configuration

The URL of the assertion Worker is not in the bundle or in this repository.
Set `OAUTH_ASSERTION_URL` (an `https` URL) on the `bskyweb` deployment and
restart it. `bskyweb` writes it into the page as `window.__NORTHSKY_OAUTH__`,
and `runtimeConfig/index.web.ts` reads it on every call. A missing or invalid value
(not `https`, or with credentials) leaves OAuth unavailable. Moving the Worker
is a change of this one variable, with no rebuild. `pnpm web` serves no
`bskyweb` page, so loopback has no runtime config and needs none.

## How it fits together

- Persisted accounts get an optional `isOauthSession` marker. An OAuth account
  persists no tokens; the tokens and a non-extractable DPoP key live only in
  IndexedDB (`northsky-oauth-state`, `northsky-oauth-session`).
- `session/index.web.ts` is the only entry the rest of the app imports. The
  native `session/index.ts` has the same names and none of the OAuth libraries,
  so native bundles do not contain them.
- An OAuth session becomes a normal session bundle: the clients are built by the
  same factories as for password sessions, and the appview is routed from the
  issuer exactly as before.
- Signing out revokes the session at the PDS (`accountLifecycle.ts`, wrapped
  around the session reducer).
- The redirect URI is the site root with `response_mode=fragment`, so
  authorization codes never reach the server logs. The callback is read only
  from the fragment (it must carry `state`, `iss` and `code` or `error`), taken
  off the URL at module load and finished before a stored account resumes.
  Query strings are never touched, and nothing runs inside a frame or when
  OAuth is unavailable: the web signup captcha loads the app in an iframe and
  reads its own `?state=&code=` from it.
- A session whose granted scope lacks a required entry, or contains any
  `transition:*` entry, is signed out at once and no account is created. The
  sign-in screen then explains it and offers the password form.
- Each `ScopeMissingError` response is logged once with the scope name (DIDs
  replaced) and the method. Logs never contain tokens or DIDs.

## Scope and coverage

`config.json` is the one source of the scope. `scopeCoverage.test.ts` checks
that every audience the app can select is covered: both routed appviews, the
search and transfer endpoints, chat, reports and appeals, the moderation inbox,
feed feedback, video upload, and the custom record collections.

Known method-level gaps, logged when they happen and not worked around:

- The five `app.bsky.unspecced.getAtmosphere*` methods (Atmosphere screens) are
  not in `app.bsky.authFullApp`.
- `com.atproto.label.queryLabels` through the routed appview (Slingshot quote
  recovery) has no scope entry; recovered quotes do not render.
- Development and e2e proxy overrides (`EXPO_PUBLIC_*_PROXY_DID`) select
  audiences outside the scope.
- Push registration (`#bsky_notif`) and age assurance start are not covered;
  both are out of scope here.

### What the grant looks like

The authorization server expands each `include:<nsid>?aud=...` entry into the
concrete `rpc:`, `repo:` and `blob:` scopes of that permission set when it
issues the token, and copies every other requested entry verbatim (atproto
`oauth-provider`, `buildTokenScope`, main at `fec4a5d`). So `include:` never
appears in `getTokenInfo().scope`: the sign-in check compares only the
non-include entries (the optional email permission aside) and refuses any
`transition:*` entry. Whether an include was honoured cannot be told from the
grant; a call outside the grant shows up as a logged `ScopeMissingError`.

Open until one real login: `northsky.social` reports version 0.4.6000, which
could not be matched to an upstream release, and its
`/.well-known/oauth-authorization-server` lists only `atproto` and the
`transition:*` scopes in `scopes_supported`. The first real login should
confirm that the pushed authorization request accepts the granular and
`include:` scopes, and that a refusal looks like the `ScopeMissingError` above.

### Changing the scope

Edit `config.json` only; the client requests exactly that list. Then run

```sh
node src/features/oauth/scripts/generate-client-metadata.mjs
```

and commit the regenerated `bskyweb/static/oauth-client-metadata.json`
(`metadataFile.test.ts` fails while it is stale). A scope change has to ship as
a full image release, not as statics alone: in remote-statics mode the metadata
comes from the binary and the JS from S3, so a mismatch would request a scope
the served metadata does not declare. Existing sessions keep the grant they
have; refusals show up in the log.

## Rotating the key

Needed to replace the test key with a vault-held one, and on any later
rotation. Run on a trusted machine; the private key goes to a file outside the
repository (or straight into the secret) and is never committed or pasted into
a shared transcript.

```sh
umask 077
node src/features/oauth/scripts/generate-keypair.mjs --force --kid northsky-2027-01 \
  > ~/private-jwk.json                       # outside the repo; keep it in the vault
node src/features/oauth/scripts/generate-client-metadata.mjs
cd src/features/oauth/worker
wrangler secret put OAUTH_PRIVATE_JWK < ~/private-jwk.json
```

Then commit `public-jwks.json` and `bskyweb/static/oauth-client-metadata.json`
and release the image; deploy the Worker secret and the image together. A
`kid` that does not start with `test-` marks a deliberate key; the script's
default is a `test-` name so a throwaway key is recognisable in the served
metadata.

The Worker holds one key, and every session remembers the `kid` it signed in
with. After a rotation the old `kid` is gone, so existing sessions cannot
refresh and their users sign in again. Between the secret and the image
changing, token requests are rejected by the authorization server; the app
keeps the session and retries.

## Local development

```sh
pnpm web
```

Open `http://localhost:8081`; it moves to `127.0.0.1:8081`. Sign in with a
Northsky account.

## Worker

See `worker/README.md` for what it signs, the settings, deployment and key
rotation.

`src/brand/appview.ts` also exports `KNOWN_APPVIEWS`; `src/brand/` is
Northsky-owned, so that edit has no marker.

## Upstream files touched

Each edit carries a `// northsky:` comment (JSON cannot; those are listed here).

- `package.json`, `pnpm-lock.yaml`: `@atproto/oauth-client`,
  `@atproto/jwk-webcrypto`, `@atproto/jwk-jose`
- `jest/common.json`: `@atproto-labs/*` is transformed for Jest
- `src/state/persisted/schema.ts`, `src/state/session/{reducer,util,session-core,types,index}.ts(x)`,
  and the test `src/state/session/__tests__/session-core-test.ts` (mock types)
- `src/state/shell/logged-out.tsx`, `src/App.web.tsx`
- `src/screens/Login/{index,LoginForm,ChooseAccountForm}.tsx`,
  `src/components/AccountList.tsx`, `src/lib/hooks/useAccountSwitcher.ts`
- `src/components/dialogs/EmailDialog/index.tsx`,
  `src/screens/Settings/{AccountSettings,AppPasswords}.tsx`,
  `src/screens/Settings/components/DeleteAccountDialog.tsx`,
  `src/screens/Deactivated.tsx`, `src/state/queries/app-passwords.ts`
- `bskyweb/cmd/bskyweb/{main,server,renderer}.go`, `bskyweb/templates/base.html`,
  `bskyweb/example.env`; new `bskyweb/cmd/bskyweb/oauth.go`

## Prerequisites outside this repository

- The PDS exposes `WWW-Authenticate` in `Access-Control-Expose-Headers`. Without
  it the browser cannot see a DPoP-nonce or invalid-token challenge on a
  resource request, so requests fail after a nonce rotation.
- `https://northsky.app/oauth-client-metadata.json` is served.
- The Worker is deployed with its key and `OAUTH_ASSERTION_URL` is set.
