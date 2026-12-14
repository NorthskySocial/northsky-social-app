import {type Agent} from '@atproto/lex'
import {
  AuthMethodUnsatisfiableError,
  type OAuthSession,
  TokenInvalidError,
  TokenRefreshError,
  TokenRevokedError,
} from '@atproto/oauth-client'

import {BSKY_SERVICE} from '#/lib/constants'
import {logger} from '#/logger'
import {
  buildAppviewClient,
  buildChatClient,
  buildPdsClient,
} from '#/state/session/clients'
import {configureModerationForAccount} from '#/state/session/moderation'
import {
  disposeBundle,
  type OnSessionChange,
  registerBundleKillSwitch,
} from '#/state/session/session-core'
import {type SessionAccount} from '#/state/session/types'
import {prefetchAgeAssuranceServerData} from '#/ageAssurance/data'
import {features} from '#/analytics'
import {resolveAppViewForService} from '#/brand/appview'
import {com} from '#/lexicons'
import {OAUTH_SCOPE_ENTRIES} from '../config'
import {OAuthScopeRefusedError, OAuthSessionGoneError} from '../errors'
import {type OAuthSessionBundle} from '../types'
import {getOAuthClient, setSessionDeletedHandler} from './client'
import {describeOAuthError, findInCauseChain, redactDids} from './errors'
import {
  findMissingScopes,
  hasTransitionScope,
  parseScopeMissing,
} from './scopeCheck'

const SNAPSHOT_TIMEOUT_MS = 10_000

/**
 * The library reports a session it deleted (refresh refused, token revoked)
 * through one client-wide callback. This maps the account back to the live
 * bundle that should react; a bundle registers only once it is armed.
 */
const deletedSessionCallbacks = new Map<string, (cause: unknown) => void>()

/*
 * Bundles still being prepared. A deletion that lands before a bundle is armed
 * has nobody to tell, so the preparing bundle notes it and fails instead of
 * returning an account whose credentials are already gone.
 */
const preparingSessionCallbacks = new Map<string, (cause: unknown) => void>()

function dispatchSessionDeleted(did: string, cause: unknown) {
  try {
    deletedSessionCallbacks.get(did)?.(cause)
    preparingSessionCallbacks.get(did)?.(cause)
  } catch (e) {
    logger.error('oauth: session-deleted handler threw', describeOAuthError(e))
  }
}

function isSessionGoneError(error: unknown): boolean {
  return !!findInCauseChain(error, link =>
    link instanceof TokenRefreshError ||
    link instanceof TokenRevokedError ||
    link instanceof TokenInvalidError ||
    link instanceof AuthMethodUnsatisfiableError
      ? true
      : undefined,
  )
}

/**
 * Library errors carry the account DID as a property and in their message.
 * What leaves this module is a fork-owned error with the sanitized message
 * only, so upstream log sites cannot leak the DID. A dead session is told
 * apart by its class.
 */
function toSanitizedError(error: unknown): Error {
  const {kind, safeMessage} = describeOAuthError(error)
  const message = safeMessage ?? kind
  return isSessionGoneError(error)
    ? new OAuthSessionGoneError(message)
    : new Error(message)
}

function xrpcMethodOf(path: string): string | undefined {
  return /^\/xrpc\/([^/?#]+)/.exec(path)?.[1]
}

async function logIfScopeMissing(response: Response, path: string) {
  try {
    const scope = parseScopeMissing(
      response.status,
      await response.clone().json(),
    )
    if (scope !== undefined) {
      logger.warn('oauth: scope missing', {
        scope: redactDids(scope),
        lxm: xrpcMethodOf(path),
      })
    }
  } catch {
    // not JSON: not a ScopeMissingError
  }
}

/** Account snapshot from the server's own view of the session. */
async function snapshotAccount(
  session: OAuthSession,
  pdsClient: OAuthSessionBundle['pdsClient'],
  refreshToken: boolean,
): Promise<SessionAccount> {
  if (refreshToken) await session.getTokenInfo(true)
  const data = await pdsClient.call(com.atproto.server.getSession, {})
  // Read after the request: it may have refreshed the token and moved to
  // another PDS, and the account data must pair with that audience.
  const tokenInfo = await session.getTokenInfo(false)
  const service = new URL(session.serverMetadata.issuer).toString()
  // Fixed key order: the reducer compares accounts through JSON.stringify.
  return {
    service,
    did: data.did,
    handle: data.handle,
    email: data.email,
    emailConfirmed: data.emailConfirmed || false,
    emailAuthFactor: data.emailAuthFactor || false,
    signupQueued: false,
    active: data.active,
    status: data.status,
    pdsUrl: new URL(tokenInfo.aud).toString(),
    isSelfHosted: !service.startsWith(BSKY_SERVICE),
    isOauthSession: true,
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  // Not Promise.withResolvers: the supported browser floor predates it.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Build a bundle over an OAuth session, as the password factories do over a
 * `PasswordSession`. `login` mode first checks that the server granted what
 * the app needs: a session that lacks it is signed out and no bundle exists
 * (a partial grant would fail on first use, far from the cause).
 */
export async function createOAuthSessionBundle(
  session: OAuthSession,
  onSessionChange: OnSessionChange,
  mode: 'login' | 'resume',
  storedAccount?: SessionAccount,
): Promise<{account: SessionAccount; bundle: OAuthSessionBundle}> {
  let killed = false
  const did = session.did
  let deletedWhilePreparing: {cause: unknown} | undefined
  const onDeletedWhilePreparing = (cause: unknown) => {
    deletedWhilePreparing = {cause}
  }
  const kill = () => {
    killed = true
    if (deletedSessionCallbacks.get(did) === onDeleted) {
      deletedSessionCallbacks.delete(did)
    }
    if (preparingSessionCallbacks.get(did) === onDeletedWhilePreparing) {
      preparingSessionCallbacks.delete(did)
    }
  }
  const agent: Agent = {
    get did() {
      return session.did
    },
    async fetchHandler(path, init) {
      if (killed) throw new Error('session disposed')
      const response = await session.fetchHandler(path, init)
      if (response.status === 403) await logIfScopeMissing(response, path)
      return response
    },
  }
  const appview = resolveAppViewForService(session.serverMetadata.issuer)
  const bundle: OAuthSessionBundle = {
    session,
    appview,
    appviewClient: buildAppviewClient(agent, appview),
    pdsClient: buildPdsClient(agent),
    chatClient: buildChatClient(agent),
    get service() {
      return new URL(session.serverMetadata.issuer)
    },
  }
  const onDeleted = (cause: unknown) => {
    logger.warn('oauth: session ended', describeOAuthError(cause))
    onSessionChange(bundle, did, 'expired')
  }
  registerBundleKillSwitch(bundle, kill)
  setSessionDeletedHandler(dispatchSessionDeleted)
  preparingSessionCallbacks.set(did, onDeletedWhilePreparing)

  let account!: SessionAccount
  try {
    if (mode === 'login') {
      const {scope} = await session.getTokenInfo(false)
      const missing = findMissingScopes(scope, OAUTH_SCOPE_ENTRIES)
      if (hasTransitionScope(scope) || missing.length > 0) {
        try {
          await session.signOut()
        } catch (e) {
          logger.warn(
            'oauth: sign-out after refusal failed',
            describeOAuthError(e),
          )
        }
        throw new OAuthScopeRefusedError(missing.map(redactDids))
      }
    }

    if (mode === 'resume' && storedAccount) {
      try {
        account = await withTimeout(
          snapshotAccount(session, bundle.pdsClient, false),
          SNAPSHOT_TIMEOUT_MS,
        )
      } catch (e) {
        if (isSessionGoneError(e)) throw e // sanitized by the resume entry
        // Offline or slow: keep the stored account; requests recover later.
        logger.warn('oauth: using stored account', describeOAuthError(e))
        account = storedAccount
      }
    } else {
      account = await snapshotAccount(session, bundle.pdsClient, false)
    }

    const gates = features.refresh({
      strategy: mode === 'login' ? 'prefer-fresh-gates' : 'prefer-low-latency',
    })
    configureModerationForAccount(bundle, account)
    const ageAssurance = prefetchAgeAssuranceServerData({
      appviewClient: bundle.appviewClient,
      accountClient: bundle.pdsClient,
    })
    await Promise.all([gates, ageAssurance])
    if (deletedWhilePreparing) throw deletedWhilePreparing.cause
  } catch (e) {
    disposeBundle(bundle)
    throw e
  }

  deletedSessionCallbacks.set(did, onDeleted)
  if (preparingSessionCallbacks.get(did) === onDeletedWhilePreparing) {
    preparingSessionCallbacks.delete(did)
  }
  return {account, bundle}
}

/** Resume the stored OAuth session of `storedAccount` into a bundle. */
export async function resumeOAuthSessionBundle(
  storedAccount: SessionAccount,
  onSessionChange: OnSessionChange,
): Promise<{account: SessionAccount; bundle: OAuthSessionBundle}> {
  try {
    // Local read: the first request refreshes the token if it has expired.
    const session = await getOAuthClient().restore(storedAccount.did, false)
    return await createOAuthSessionBundle(
      session,
      onSessionChange,
      'resume',
      storedAccount,
    )
  } catch (e) {
    throw toSanitizedError(e)
  }
}

/** Refresh the token and re-read the account from the server. */
export async function refreshOAuthAccount(
  bundle: OAuthSessionBundle,
): Promise<SessionAccount> {
  try {
    return await snapshotAccount(bundle.session, bundle.pdsClient, true)
  } catch (e) {
    throw toSanitizedError(e)
  }
}
