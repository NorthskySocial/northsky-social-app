import {OAuthClient} from '@atproto/oauth-client'

import {logger} from '#/logger'
import {networkAwareFetch} from '#/state/session/network'
import {
  buildConfidentialClientMetadata,
  buildLoopbackClientMetadata,
  OAUTH_HANDLE_RESOLVER,
  OAUTH_SCOPE,
  type OAuthEnvironment,
  type PublicJwks,
  resolveOAuthEnvironment,
} from '../config'
import {OAuthUnavailableError} from '../errors'
import publicJwks from '../public-jwks.json'
import {encodeReturnState} from '../returnPath'
import {getOAuthRuntimeConfig} from '../runtimeConfig'
import {type SessionDeletedHandler} from '../types'
import {describeOAuthError} from './errors'
import {RemoteAssertionKey} from './remoteKey'
import {createOAuthRuntime} from './runtime'
import {createOAuthSessionStore, createOAuthStateStore} from './stores'

let client: OAuthClient | undefined
let sessionDeletedHandler: SessionDeletedHandler | undefined

/** Filled by the session bundle code (it needs the provider's callbacks). */
export function setSessionDeletedHandler(
  handler: SessionDeletedHandler | undefined,
) {
  sessionDeletedHandler = handler
}

function currentEnvironment(): OAuthEnvironment {
  if (typeof window === 'undefined') return 'disabled'
  return resolveOAuthEnvironment(window.location)
}

function hasAuthorizationHeader(
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
): boolean {
  const headers =
    init?.headers ??
    (typeof Request !== 'undefined' && input instanceof Request
      ? input.headers
      : undefined)
  return headers !== undefined && new Headers(headers).has('authorization')
}

/**
 * Resource requests (with an access token) feed the reachability signal like
 * password sessions do; discovery requests to a host the user typed do not
 * (see the pre-auth client rule in `src/lib/lexClient.ts`).
 */
export const sessionFetch: typeof fetch = (input, init) =>
  hasAuthorizationHeader(input, init)
    ? networkAwareFetch(input, init)
    : fetch(input, init)

let warnedMissingRuntimeConfig = false

export function isOAuthAvailable(): boolean {
  const environment = currentEnvironment()
  if (
    environment === 'disabled' ||
    typeof crypto !== 'object' ||
    !crypto?.subtle ||
    typeof indexedDB === 'undefined'
  ) {
    return false
  }
  if (environment === 'confidential' && !getOAuthRuntimeConfig()) {
    // Production without `OAUTH_ASSERTION_URL`: say so once, show passwords.
    if (!warnedMissingRuntimeConfig) {
      warnedMissingRuntimeConfig = true
      logger.warn('oauth: runtime configuration missing')
    }
    return false
  }
  return true
}

function createClient(): OAuthClient {
  if (!isOAuthAvailable()) throw new OAuthUnavailableError()
  const shared = {
    responseMode: 'fragment',
    runtimeImplementation: createOAuthRuntime(),
    stateStore: createOAuthStateStore(),
    sessionStore: createOAuthSessionStore(),
    handleResolver: OAUTH_HANDLE_RESOLVER,
    fetch: sessionFetch,
    onSessionDeleted: (did: string, cause: unknown) => {
      logger.warn('oauth: session deleted', describeOAuthError(cause))
      sessionDeletedHandler?.(did, cause)
    },
  } as const
  if (currentEnvironment() === 'confidential') {
    const jwks = publicJwks as PublicJwks
    return new OAuthClient({
      ...shared,
      clientMetadata: buildConfidentialClientMetadata(jwks),
      keyset: [
        new RemoteAssertionKey(
          jwks.keys[0],
          () => getOAuthRuntimeConfig()?.assertionUrl,
        ),
      ],
    })
  }
  return new OAuthClient({
    ...shared,
    clientMetadata: buildLoopbackClientMetadata({port: window.location.port}),
  })
}

export function getOAuthClient(): OAuthClient {
  client ??= createClient()
  return client
}

function currentReturnPath(): string {
  return window.location.pathname
}

export async function startOAuthSignIn(
  input: string,
  options?: {prompt?: 'consent'},
): Promise<never> {
  const handle = input.trim().replace(/^@/, '')
  const state = encodeReturnState(currentReturnPath())
  const url = await getOAuthClient().authorize(handle, {
    scope: OAUTH_SCOPE,
    ...(state ? {state} : {}),
    ...(options?.prompt ? {prompt: options.prompt} : {}),
  })
  window.location.assign(url.href)
  // The page is being replaced; callers must not continue.
  return new Promise<never>(() => {})
}

/** Best effort: signing out locally must never fail because revocation did. */
export async function revokeOAuthSession(did: string): Promise<void> {
  try {
    await getOAuthClient().revoke(did)
  } catch (e) {
    logger.warn('oauth: revoke failed', describeOAuthError(e))
  }
}
