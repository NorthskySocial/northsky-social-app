import {OAUTH_OPTIONAL_SCOPES} from '../config'
import {decode} from '../scopeEntry'

/**
 * Canonical form of one scope entry: the part before `?`, then its query
 * parameters percent-decoded and sorted. The server may reorder parameters
 * (for example the `lxm` list of an `rpc` entry) when it echoes the grant.
 */
export function normalizeScopeEntry(entry: string): string {
  const queryAt = entry.indexOf('?')
  if (queryAt === -1) return entry
  const params = entry
    .slice(queryAt + 1)
    .split('&')
    .map(pair => {
      const eq = pair.indexOf('=')
      return eq === -1
        ? ([decode(pair), ''] as const)
        : ([decode(pair.slice(0, eq)), decode(pair.slice(eq + 1))] as const)
    })
    .sort(([ka, va], [kb, vb]) =>
      ka === kb ? (va < vb ? -1 : va > vb ? 1 : 0) : ka < kb ? -1 : 1,
    )
  return `${entry.slice(0, queryAt)}?${params.map(([k, v]) => `${k}=${v}`).join('&')}`
}

function toEntries(scope: string): string[] {
  return scope.split(' ').filter(Boolean)
}

/**
 * Requested entries the server did not grant, except the optional ones.
 *
 * `include:<nsid>` entries are not compared: the authorization server expands
 * each one into the concrete `rpc:`, `repo:` and `blob:` scopes of the
 * permission set when it issues the token, so `include:` never appears in a
 * granted scope (atproto `oauth-provider` `buildTokenScope`, main at fec4a5d).
 * Whether an include was honoured cannot be told from the grant; a refused
 * call shows up as a logged `ScopeMissingError`. Every other entry is copied
 * into the grant verbatim and must be present.
 */
export function findMissingScopes(
  granted: string,
  requested: readonly string[],
  optional: readonly string[] = OAUTH_OPTIONAL_SCOPES,
): string[] {
  const grantedSet = new Set(toEntries(granted).map(normalizeScopeEntry))
  const optionalSet = new Set(optional.map(normalizeScopeEntry))
  return requested.filter(entry => {
    if (entry.startsWith('include:')) return false
    const normalized = normalizeScopeEntry(entry)
    return !grantedSet.has(normalized) && !optionalSet.has(normalized)
  })
}

export function hasTransitionScope(granted: string): boolean {
  return toEntries(granted).some(entry => entry.startsWith('transition:'))
}

const SCOPE_MISSING_RE = /Missing required scope "([^"]+)"/

/**
 * The scope name from a `ScopeMissingError` response, `'unknown'` when the
 * error code matches but the message does not, `undefined` for any other
 * response.
 *
 * The wire format is from the atproto source (main at fec4a5d):
 * `ScopeMissingError` (`oauth-scopes`) carries status 403, and `xrpc-server`
 * answers `{error: 'ScopeMissingError', message: 'Missing required scope
 * "<scope>"'}`. The deployed northsky.social PDS reports version 0.4.6000,
 * which could not be matched to an upstream release, so this still has to be
 * confirmed by one real login.
 */
export function parseScopeMissing(
  status: number,
  body: unknown,
): string | undefined {
  if (status !== 403 || typeof body !== 'object' || body === null) {
    return undefined
  }
  const {error, message} = body as {error?: unknown; message?: unknown}
  if (error !== 'ScopeMissingError') return undefined
  const match =
    typeof message === 'string' ? SCOPE_MISSING_RE.exec(message) : null
  return match?.[1] ?? 'unknown'
}
