/**
 * The page a user started sign-in from is carried in the client-side OAuth
 * state (it never leaves the browser; the authorization server only sees the
 * random state key). Only a plain same-site path is accepted, so a crafted
 * state cannot turn the post-sign-in navigation into an open redirect.
 */

const MAX_RETURN_PATH_LENGTH = 512

export function isSafeReturnPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= MAX_RETURN_PATH_LENGTH &&
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !/[\\?#\u0000-\u001f]/.test(path)
  )
}

/** `undefined` when there is nothing worth carrying (root or unsafe path). */
export function encodeReturnState(path: string): string | undefined {
  if (path === '/' || !isSafeReturnPath(path)) return undefined
  return JSON.stringify({returnTo: path})
}

export function parseReturnState(
  state: string | undefined,
): string | undefined {
  if (!state) return undefined
  try {
    const parsed: unknown = JSON.parse(state)
    const returnTo =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as {returnTo?: unknown}).returnTo
        : undefined
    return isSafeReturnPath(returnTo) ? returnTo : undefined
  } catch {
    return undefined
  }
}
