import {logger} from '#/logger'
import * as persisted from '#/state/persisted'
import {type SessionApiContext} from '#/state/session/types'
import {isUnclaimedOAuthSession} from '../account'
import {OAuthScopeRefusedError} from '../errors'
import {setSignInNotice, type SignInNotice} from '../notice'
import {parseReturnState} from '../returnPath'
import {getOAuthClient, isOAuthAvailable, revokeOAuthSession} from './client'
import {describeOAuthError, getOAuthErrorCode} from './errors'

let capturedParams: URLSearchParams | undefined
let pendingSignIn: Promise<boolean> | undefined

/**
 * Run once at module load, before anything renders.
 *
 * It does nothing when OAuth is unavailable, and nothing inside a frame: the
 * web signup captcha loads the app in a same-origin iframe and reads its own
 * `?state=&code=` query from it, so this must never touch a query string. This
 * client's callbacks arrive in the fragment (`responseMode: 'fragment'`) and
 * carry `iss` (RFC 9207).
 *
 * On `localhost` or `[::1]` it moves the page to `127.0.0.1`: the loopback redirect URI
 * uses the IP, and IndexedDB (where the pending authorization lives) is per
 * origin.
 *
 * Otherwise it takes the callback parameters out of the URL at once. The
 * authorization code is single use and the startup effect can run twice, so a
 * second reader that still saw the parameters would replay a spent code; a
 * reload must not retry it either.
 */
export function prepareOAuthLaunch(): void {
  if (typeof window === 'undefined' || window.self !== window.top) return
  if (!isOAuthAvailable()) return
  const {location, history} = window
  if (location.hostname === 'localhost' || location.hostname === '[::1]') {
    const url = new URL(location.href)
    url.hostname = '127.0.0.1'
    location.replace(url.href)
    return
  }
  const params = new URLSearchParams(location.hash.slice(1))
  if (
    !params.has('state') ||
    !params.has('iss') ||
    !(params.has('code') || params.has('error'))
  ) {
    return
  }
  capturedParams = params
  history.replaceState(null, '', location.pathname + location.search)
}

function noticeFor(error: unknown, params: URLSearchParams): SignInNotice {
  const code = params.get('error') || getOAuthErrorCode(error)
  if (error instanceof OAuthScopeRefusedError || code === 'invalid_scope') {
    return {kind: 'scope-refused'}
  }
  if (code === 'access_denied') return {kind: 'denied'}
  return {kind: 'failed'}
}

async function complete(
  login: SessionApiContext['login'],
  params: URLSearchParams,
): Promise<boolean> {
  try {
    const {session, state} = await getOAuthClient().callback(params)
    try {
      await login(
        {service: '', identifier: '', password: '', oauthSession: session},
        'LoginForm',
      )
    } catch (e) {
      /*
       * The exchange stored a live session that no account refers to. A scope
       * refusal already signed it out.
       */
      if (
        !(e instanceof OAuthScopeRefusedError) &&
        isUnclaimedOAuthSession(session.did, persisted.get('session').accounts)
      ) {
        await revokeOAuthSession(session.did)
      }
      throw e
    }
    const returnTo = parseReturnState(state ?? undefined)
    if (returnTo) window.history.replaceState(null, '', returnTo)
    return true
  } catch (e) {
    // The notice carries no DID or token; the log line is sanitized too.
    logger.warn('oauth: sign-in callback failed', describeOAuthError(e))
    setSignInNotice(noticeFor(e, params))
    return false
  }
}

/**
 * Finish a sign-in the page was loaded back from. Resolves `true` when the
 * user is signed in (the caller then skips resuming a stored account) and
 * `false` when there was nothing to finish or it failed (a notice is then
 * waiting for the sign-in screen). Shared per page load.
 */
export function finishOAuthSignIn(
  login: SessionApiContext['login'],
): Promise<boolean> {
  pendingSignIn ??= capturedParams
    ? complete(login, capturedParams)
    : Promise.resolve(false)
  return pendingSignIn
}
