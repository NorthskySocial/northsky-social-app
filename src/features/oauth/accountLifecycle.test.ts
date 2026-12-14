import {describe, expect, it, jest} from '@jest/globals'

import {defaults, tryParse, tryStringify} from '#/state/persisted/schema'
import {
  type Action,
  getInitialState,
  reducer,
  type State,
} from '#/state/session/reducer'
import {type SessionAccount} from '#/state/session/types'
import {revokeOAuthSession} from '#/features/oauth/session'

jest.mock('#/features/oauth/session', () => ({
  revokeOAuthSession: jest.fn(() => Promise.resolve()),
}))
jest.mock('#/lib/notifications/notifications', () => ({
  unregisterPushToken: () => Promise.resolve(),
}))
jest.mock('#/state/session/util', () => ({
  createTemporaryClientsAndResume: () => Promise.resolve([]),
}))
jest.mock('#/state/birthdate')
jest.mock('#/ageAssurance/data')
jest.mock('#/ageAssurance/state', () => ({
  unsafeGetAndComputeAgeAssurance: () => ({state: {}}),
}))

const revoke = jest.mocked(revokeOAuthSession)

function oauthAccount(did: SessionAccount['did']): SessionAccount {
  return {
    service: 'https://northsky.social/',
    did,
    handle: `${did}.test`,
    isOauthSession: true,
  }
}

function passwordAccount(did: SessionAccount['did']): SessionAccount {
  return {
    service: 'https://example.com/',
    did,
    handle: `${did}.test`,
    accessJwt: 'a',
    refreshJwt: 'r',
  }
}

function run(state: State, ...actions: Action[]) {
  return actions.reduce(reducer, state)
}

function signedIn() {
  const oauthBundle = {service: new URL('https://northsky.social')}
  const state = run(getInitialState([passwordAccount('did:plc:pw')]), {
    type: 'switched-to-account',
    newBundle: oauthBundle,
    newAccount: oauthAccount('did:plc:oauth'),
  })
  return {state, oauthBundle}
}

beforeEach(() => revoke.mockClear())

describe('OAuth account lifecycle', () => {
  it('revokes and clears the marker when the current account signs out', () => {
    const {state} = signedIn()
    const next = run(state, {type: 'logged-out-current-account'})
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith('did:plc:oauth')
    expect(
      next.accounts.find(a => a.did === 'did:plc:oauth')?.isOauthSession,
    ).toBe(undefined)
    expect(next.needsPersist).toBe(true)
  })

  it('revokes every marked account on sign-out everywhere, and only those', () => {
    const {state} = signedIn()
    const next = run(
      {...state, accounts: [...state.accounts, oauthAccount('did:plc:oauth2')]},
      {type: 'logged-out-every-account'},
    )
    expect(revoke.mock.calls.map(c => c[0]).sort()).toEqual([
      'did:plc:oauth',
      'did:plc:oauth2',
    ])
    expect(next.accounts.some(a => a.isOauthSession)).toBe(false)
    expect(next.needsPersist).toBe(true)
  })

  it('revokes a removed OAuth account but not a password account', () => {
    const {state} = signedIn()
    run(state, {type: 'removed-account', accountDid: 'did:plc:pw'})
    expect(revoke).not.toHaveBeenCalled()
    run(state, {type: 'removed-account', accountDid: 'did:plc:oauth'})
    expect(revoke).toHaveBeenCalledTimes(1)
  })

  it('does not revoke an unmarked current account', () => {
    const state = run(getInitialState([]), {
      type: 'switched-to-account',
      newBundle: {service: new URL('https://example.com')},
      newAccount: passwordAccount('did:plc:pw'),
    })
    run(state, {type: 'logged-out-current-account'})
    expect(revoke).not.toHaveBeenCalled()
  })

  it('never revokes when syncing accounts from another tab', () => {
    const {state} = signedIn()
    const next = run(state, {
      type: 'synced-accounts',
      syncedAccounts: [passwordAccount('did:plc:pw')],
      syncedCurrentDid: undefined,
    })
    expect(revoke).not.toHaveBeenCalled()
    expect(next.accounts).toHaveLength(1)
  })

  it('clears the marker without revoking when the server ended the session', () => {
    const {state, oauthBundle} = signedIn()
    const next = run(state, {
      type: 'received-session-event',
      bundle: oauthBundle,
      accountDid: 'did:plc:oauth',
      refreshedAccount: undefined,
      sessionEvent: 'expired',
    })
    expect(next.currentBundleState.did).toBeUndefined()
    expect(
      next.accounts.find(a => a.did === 'did:plc:oauth')?.isOauthSession,
    ).toBe(undefined)
    expect(revoke).not.toHaveBeenCalled()
  })

  it('clears the marker, without revoking, when the stored session is gone', () => {
    const {state} = signedIn()
    const next = run(
      {...state, accounts: [...state.accounts, oauthAccount('did:plc:oauth2')]},
      {type: 'oauth-session-missing', accountDid: 'did:plc:oauth2'},
    )
    expect(
      next.accounts.find(a => a.did === 'did:plc:oauth2')?.isOauthSession,
    ).toBeUndefined()
    expect(
      next.accounts.find(a => a.did === 'did:plc:oauth')?.isOauthSession,
    ).toBe(true)
    expect(next.needsPersist).toBe(true)
    expect(revoke).not.toHaveBeenCalled()
  })

  it('ignores session events of a replaced bundle', () => {
    const {state} = signedIn()
    const next = run(state, {
      type: 'received-session-event',
      bundle: {service: new URL('https://northsky.social')},
      accountDid: 'did:plc:oauth',
      refreshedAccount: undefined,
      sessionEvent: 'expired',
    })
    expect(next).toBe(state)
  })
})

describe('persisted schema', () => {
  const base: SessionAccount = {
    service: 'https://northsky.social/',
    did: 'did:plc:abcdefghijklmnopqrstuvwx',
    handle: 'a.test',
  }

  function roundTrip(account: SessionAccount) {
    const raw = tryStringify({
      ...defaults,
      session: {accounts: [account], currentAccount: undefined},
    })
    return tryParse(raw!)?.session.accounts[0]
  }

  it('parses accounts with and without the marker', () => {
    expect(roundTrip(base)).toEqual(base)
    expect(roundTrip({...base, isOauthSession: true})?.isOauthSession).toBe(
      true,
    )
  })
})
