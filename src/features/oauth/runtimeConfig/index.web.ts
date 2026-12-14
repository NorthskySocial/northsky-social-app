import {type OAuthRuntimeConfig} from '../types'

declare global {
  // eslint-disable-next-line no-var
  var __NORTHSKY_OAUTH__: unknown
}

/**
 * `bskyweb` writes the URL of the assertion Worker into the document from its
 * environment (`OAUTH_ASSERTION_URL`), so moving the Worker needs a restart and
 * not a rebuild. Read on every call, never cached at module load, and accepted
 * only when it is an `https` URL without credentials.
 */
export function getOAuthRuntimeConfig(): OAuthRuntimeConfig | undefined {
  const value = globalThis.__NORTHSKY_OAUTH__
  if (typeof value !== 'object' || value === null) return undefined
  const {assertionUrl} = value as {assertionUrl?: unknown}
  if (typeof assertionUrl !== 'string') return undefined
  try {
    const url = new URL(assertionUrl)
    if (url.protocol !== 'https:' || url.username || url.password) {
      return undefined
    }
  } catch {
    return undefined
  }
  return {assertionUrl}
}
