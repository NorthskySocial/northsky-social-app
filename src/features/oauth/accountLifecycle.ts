import {type Action, type State} from '#/state/session/reducer'
import {type SessionAccount} from '#/state/session/types'
import {revokeOAuthSession} from './session'

type Reducer = (state: State, action: Action) => State

function withoutMarker(account: SessionAccount): SessionAccount {
  const {isOauthSession: _marker, ...rest} = account
  return rest
}

function clearMarkers(state: State, dids: ReadonlySet<string>): State {
  return {
    ...state,
    accounts: state.accounts.map(a => (dids.has(a.did) ? withoutMarker(a) : a)),
    needsPersist: true,
  }
}

/**
 * Sign-out handling for OAuth accounts, wrapped around the session reducer so
 * the upstream reducer cases stay untouched: signing out drops the marker
 * (the account then shows as signed out, like a password account whose tokens
 * were cleared) and revokes the OAuth session at the PDS.
 *
 * `synced-accounts` never revokes: a tab replaying an old sign-out broadcast
 * after another tab signed in again would otherwise revoke the new session.
 * A session that the authorization server ended (`received-session-event`)
 * is already deleted in the OAuth store, so only the marker is cleared.
 */
export function withOAuthAccountLifecycle(
  reducer: Reducer,
  revoke: (did: string) => Promise<void> = revokeOAuthSession,
): Reducer {
  return (state, action) => {
    const next = reducer(state, action)
    switch (action.type) {
      case 'oauth-session-missing': {
        // The stored session is gone: show the account as signed out.
        const account = state.accounts.find(a => a.did === action.accountDid)
        return account?.isOauthSession
          ? clearMarkers(next, new Set([account.did]))
          : next
      }
      case 'logged-out-current-account': {
        const did = state.currentBundleState.did
        const account = state.accounts.find(a => a.did === did)
        if (!account?.isOauthSession) return next
        void revoke(account.did)
        return clearMarkers(next, new Set([account.did]))
      }
      case 'logged-out-every-account': {
        const marked = state.accounts.filter(a => a.isOauthSession)
        if (marked.length === 0) return next
        for (const account of marked) void revoke(account.did)
        return clearMarkers(next, new Set(marked.map(a => a.did)))
      }
      case 'removed-account': {
        const account = state.accounts.find(a => a.did === action.accountDid)
        if (account?.isOauthSession) void revoke(account.did)
        return next
      }
      case 'received-session-event': {
        const wasCurrent = state.currentBundleState.did === action.accountDid
        const loggedOut = next.currentBundleState.did === undefined
        const account = state.accounts.find(a => a.did === action.accountDid)
        if (wasCurrent && loggedOut && account?.isOauthSession) {
          return clearMarkers(next, new Set([account.did]))
        }
        return next
      }
      default:
        return next
    }
  }
}
