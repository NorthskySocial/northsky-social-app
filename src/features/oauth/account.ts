import {type SessionAccount} from '#/state/session/types'

/** Does this account sign in through OAuth (no JWTs are persisted for it)? */
export function isOAuthAccount(account: SessionAccount): boolean {
  return !!account.isOauthSession
}

/** Is there a session to resume for this account, of either kind? */
export function hasStoredSession(account: SessionAccount): boolean {
  return !!account.isOauthSession || !!account.refreshJwt
}

/**
 * An OAuth session whose grant did not include the email permission: the
 * server omits the email and its confirmation state.
 */
export function isEmailUnavailable(account: SessionAccount): boolean {
  return !!account.isOauthSession && account.email === undefined
}

/**
 * The account page of the host that manages this account, if the URL is valid.
 * For an OAuth account that is the authorization server (the issuer, stored as
 * `service`): it serves the account page, and for an entryway it is not the
 * host of the PDS (`pdsUrl`, the token audience).
 */
export function pdsAccountPageUrl(account: SessionAccount): URL | undefined {
  try {
    return new URL(
      '/account',
      account.isOauthSession
        ? account.service
        : (account.pdsUrl ?? account.service),
    )
  } catch {
    return undefined
  }
}

/**
 * A stored OAuth session no account refers to: a sign-in stored one and then
 * failed or was superseded before an account took it over. A marked account
 * for the same DID means the session replaced that account's (re-consent), so
 * it is in use.
 */
export function isUnclaimedOAuthSession(
  did: string,
  accounts: readonly SessionAccount[],
): boolean {
  return !accounts.some(a => a.did === did && a.isOauthSession)
}
