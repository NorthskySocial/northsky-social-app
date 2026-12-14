/**
 * Native: OAuth sessions are web-only. Same names as `index.web.ts`; the
 * OAuth libraries are never imported here (type imports are erased), so they
 * stay out of the native bundle.
 */
import {type OAuthSession} from '@atproto/oauth-client'

import {type OnSessionChange} from '#/state/session/session-core'
import {
  type SessionAccount,
  type SessionApiContext,
} from '#/state/session/types'
import {type OAuthSessionBundle} from '../types'

type BundleAndAccount = {account: SessionAccount; bundle: OAuthSessionBundle}

const webOnly = () => Promise.reject(new Error('OAuth sessions are web-only'))

export function isOAuthAvailable(): boolean {
  return false
}

export function startOAuthSignIn(
  _input: string,
  _options?: {prompt?: 'consent'},
): Promise<never> {
  return webOnly()
}

export function revokeOAuthSession(_did: string): Promise<void> {
  return Promise.resolve()
}

export function createOAuthSessionBundle(
  _session: OAuthSession,
  _onSessionChange: OnSessionChange,
  _mode: 'login' | 'resume',
  _storedAccount?: SessionAccount,
): Promise<BundleAndAccount> {
  return webOnly()
}

export function resumeOAuthSessionBundle(
  _storedAccount: SessionAccount,
  _onSessionChange: OnSessionChange,
): Promise<BundleAndAccount> {
  return webOnly()
}

export function refreshOAuthAccount(
  _bundle: OAuthSessionBundle,
): Promise<SessionAccount> {
  return webOnly()
}

export function prepareOAuthLaunch(): void {
  // nothing to capture on native
}

export function finishOAuthSignIn(
  _login: SessionApiContext['login'],
): Promise<boolean> {
  return Promise.resolve(false)
}
