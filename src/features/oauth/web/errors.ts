/**
 * Error description for logs. The OAuth library puts DIDs, token fragments
 * and full URLs (with authorization codes) into error messages, so nothing
 * from an error reaches a log without passing through here.
 */

const DID_RE = /did(?::|%3A)[a-z0-9]+(?:(?::|%3A)[a-z0-9._%-]*)+/gi
const JWT_RE = /eyJ[\w-]*(?:\.[\w-]*){0,2}/g
const URL_TAIL_RE = /(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi

export function redactDids(text: string): string {
  return text.replace(DID_RE, 'did:[redacted]')
}

const CREDENTIAL_PARAM_RE =
  /\b(code|state|iss|access_token|refresh_token|id_token|client_assertion)=[^\s&"'<>]+/g
const SESSION_STATE_RE = /(authorization session )"[^"]*"/g

function sanitize(text: string): string {
  return redactDids(
    text
      .replace(URL_TAIL_RE, '$1')
      .replace(CREDENTIAL_PARAM_RE, '$1=[redacted]')
      .replace(SESSION_STATE_RE, '$1"[redacted]"')
      .replace(JWT_RE, '[jwt]'),
  )
}

/**
 * Walks `error` and its `cause` chain (a few levels deep) and returns the
 * first link `pick` maps to something. Library errors wrap one another.
 */
export function findInCauseChain<T>(
  error: unknown,
  pick: (link: unknown) => T | undefined,
  maxDepth = 4,
): T | undefined {
  let current: unknown = error
  for (let depth = 0; depth < maxDepth && current != null; depth++) {
    const found = pick(current)
    if (found !== undefined) return found
    current =
      typeof current === 'object'
        ? (current as {cause?: unknown}).cause
        : undefined
  }
  return undefined
}

function findResponseFields(
  error: unknown,
): {error?: string; status?: number} | undefined {
  return findInCauseChain(error, link => {
    if (typeof link !== 'object') return undefined
    const value = link as Record<string, unknown>
    const oauthError = typeof value.error === 'string' ? value.error : undefined
    const status = typeof value.status === 'number' ? value.status : undefined
    return oauthError !== undefined || status !== undefined
      ? {error: oauthError, status}
      : undefined
  })
}

export type DescribedOAuthError = {
  kind: string
  safeMessage?: string
  oauthError?: string
  status?: number
}

export function describeOAuthError(cause: unknown): DescribedOAuthError {
  const kind =
    cause instanceof Error
      ? cause.constructor?.name || cause.name
      : typeof cause
  const message =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : undefined
  const fields = findResponseFields(cause)
  return {
    kind,
    ...(message ? {safeMessage: sanitize(message)} : {}),
    ...(fields?.error ? {oauthError: sanitize(fields.error)} : {}),
    ...(fields?.status !== undefined ? {status: fields.status} : {}),
  }
}

/** The `error` code the authorization server answered with, if any. */
export function getOAuthErrorCode(cause: unknown): string | undefined {
  return findResponseFields(cause)?.error
}
