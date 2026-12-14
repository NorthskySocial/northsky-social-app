import {beforeEach, describe, expect, it, jest} from '@jest/globals'
import {act, render} from '@testing-library/react-native'

import {type Schema} from '#/state/persisted/schema'
import {type SessionAccount} from '../types'

/*
 * Drives the provider with OAuth accounts. The mocks mirror
 * provider-session-events-test.tsx; the OAuth session module is replaced so a
 * test controls what each OAuth factory returns.
 */
const mockPersisted: {session: Schema['session']} = {
  session: {accounts: [], currentAccount: undefined},
}
const mockPersistedListeners: ((value: Schema['session']) => void)[] = []
const mockWrite = jest.fn<(key: string, value: unknown) => Promise<void>>(() =>
  Promise.resolve(),
)
jest.mock('#/state/persisted', () => {
  const {
    defaults,
  }: typeof import('#/state/persisted/schema') = require('#/state/persisted/schema')
  return {
    defaults,
    get: (key: string) =>
      key === 'session'
        ? mockPersisted.session
        : defaults[key as keyof typeof defaults],
    readLatest: (key: string) =>
      key === 'session'
        ? mockPersisted.session
        : defaults[key as keyof typeof defaults],
    write: (key: string, value: unknown) => mockWrite(key, value),
    onUpdate: (_key: string, cb: (value: Schema['session']) => void) => {
      mockPersistedListeners.push(cb)
      return () => {}
    },
  }
})
jest.mock('#/state/util', () => ({useCloseAllActiveElements: () => () => {}}))
jest.mock('#/components/dialogs/Context', () => ({
  useGlobalDialogsControlContext: () => ({signinDialogControl: {open() {}}}),
}))
jest.mock('#/analytics', () => ({
  AnalyticsContext: ({children}: {children: React.ReactNode}) => children,
  useAnalyticsBase: () => ({metric() {}, logger: {debug() {}, error() {}}}),
  utils: {accountToSessionMetadata: () => ({}), useMeta: () => undefined},
}))
jest.mock('#/state/shell/onboarding', () => ({
  useOnboardingDispatch: () => () => {},
}))
jest.mock('#/ageAssurance/data', () => ({
  clearAgeAssuranceServerDataForAll: () => {},
  clearAgeAssuranceServerDataForDid: () => {},
}))
jest.mock('#/lib/persisted-query-storage', () => ({
  clearPersistedQueryStorage: () => Promise.resolve(),
}))
jest.mock('#/lib/notifications/notifications', () => ({
  unregisterPushToken: () => Promise.resolve(),
}))
jest.mock('jwt-decode', () => ({jwtDecode: () => ({})}))

const mockEmitSessionDropped = jest.fn()
jest.mock('#/state/events', () => ({
  emitSessionDropped: () => mockEmitSessionDropped(),
  emitNetworkConfirmed: () => {},
  emitNetworkLost: () => {},
}))

const mockPasswordLogin = jest.fn<(...args: unknown[]) => Promise<unknown>>()
const mockPasswordResume = jest.fn<(...args: unknown[]) => Promise<unknown>>()
jest.mock('../session-core', () => ({
  ...jest.requireActual<object>('../session-core'),
  createSessionBundleAndLogin: (...args: unknown[]) =>
    mockPasswordLogin(...args),
  createSessionBundleAndResume: (...args: unknown[]) =>
    mockPasswordResume(...args),
  disposeBundle: () => {},
}))
jest.mock('../create-account', () => ({
  createSessionBundleAndCreateAccount: () => new Promise(() => {}),
}))

const mockCreateOAuth = jest.fn<(...args: unknown[]) => Promise<unknown>>()
const mockResumeOAuth = jest.fn<(...args: unknown[]) => Promise<unknown>>()
const mockRefreshOAuth = jest.fn<(...args: unknown[]) => Promise<unknown>>()
const mockRevoke = jest.fn<(did: string) => Promise<void>>(() =>
  Promise.resolve(),
)
jest.mock('#/features/oauth/session', () => ({
  createOAuthSessionBundle: (...args: unknown[]) => mockCreateOAuth(...args),
  resumeOAuthSessionBundle: (...args: unknown[]) => mockResumeOAuth(...args),
  refreshOAuthAccount: (...args: unknown[]) => mockRefreshOAuth(...args),
  revokeOAuthSession: (did: string) => mockRevoke(did),
  isOAuthAvailable: () => true,
}))

import {Provider, useSession, useSessionApi} from '#/state/session'
import {type OnSessionChange} from '#/state/session/session-core'
import {type SessionApiContext} from '#/state/session/types'
import {resolveAppViewForService} from '#/brand/appview'
import {OAuthSessionGoneError} from '#/features/oauth/errors'

const OAUTH_DID = 'did:plc:oauthaccount'
const PASSWORD_DID = 'did:plc:passwordaccount'

function oauthAccount(overrides: Partial<SessionAccount> = {}): SessionAccount {
  return {
    service: 'https://northsky.social/',
    did: OAUTH_DID,
    handle: 'alice.northsky.social',
    email: 'alice@example.com',
    emailConfirmed: false,
    pdsUrl: 'https://pds.northsky.social/',
    isOauthSession: true,
    ...overrides,
  }
}

function passwordAccount(): SessionAccount {
  return {
    service: 'https://example.com/',
    did: PASSWORD_DID,
    handle: 'bob.example.com',
    refreshJwt: 'refresh',
    accessJwt: 'access',
  }
}

// An opaque bundle: the provider treats it as an identity plus an appview.
function makeBundle(account: SessionAccount) {
  return {
    session: {did: account.did},
    appview: resolveAppViewForService(account.service),
    service: new URL(account.service),
  }
}

type Harness = {
  api: SessionApiContext
  session: () => ReturnType<typeof useSession>
}

function renderProvider(): Harness {
  let api!: SessionApiContext
  let session!: ReturnType<typeof useSession>
  function Probe() {
    api = useSessionApi()
    session = useSession()
    return null
  }
  render(
    <Provider>
      <Probe />
    </Provider>,
  )
  return {
    get api() {
      return api
    },
    session: () => session,
  }
}

async function loginWithOAuth(
  harness: Harness,
  account = oauthAccount(),
  bundle = makeBundle(account),
) {
  let onSessionChange!: OnSessionChange
  mockCreateOAuth.mockImplementationOnce((...args: unknown[]) => {
    onSessionChange = args[1] as OnSessionChange
    return Promise.resolve({bundle, account})
  })
  await act(async () => {
    await harness.api.login(
      {service: '', identifier: '', password: '', oauthSession: {} as never},
      'LoginForm',
    )
  })
  return {bundle, onSessionChange}
}

beforeEach(() => {
  mockPersisted.session = {accounts: [], currentAccount: undefined}
  mockPersistedListeners.length = 0
  mockWrite.mockClear()
  mockPasswordLogin.mockReset()
  mockPasswordResume.mockReset()
  mockCreateOAuth.mockReset()
  mockResumeOAuth.mockReset()
  mockRefreshOAuth.mockReset()
  mockRevoke.mockClear()
  mockEmitSessionDropped.mockReset()
})

describe('login', () => {
  it('signs in with an OAuth session and persists no tokens', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)

    expect(mockPasswordLogin).not.toHaveBeenCalled()
    expect(mockCreateOAuth.mock.calls[0][2]).toBe('login')
    expect(harness.session().currentAccount?.isOauthSession).toBe(true)
    const persisted = mockWrite.mock.calls.at(-1)![1] as Schema['session']
    expect(persisted.accounts[0].isOauthSession).toBe(true)
    expect(persisted.accounts[0].accessJwt).toBeUndefined()
    expect(persisted.accounts[0].refreshJwt).toBeUndefined()
  })
})

describe('superseded login', () => {
  it('revokes the OAuth session the abandoned login created', async () => {
    const harness = renderProvider()
    const account = oauthAccount()
    let release!: () => void
    mockCreateOAuth.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = () => resolve({bundle: makeBundle(account), account})
        }),
    )
    let pending!: Promise<void>
    act(() => {
      pending = harness.api.login(
        {service: '', identifier: '', password: '', oauthSession: {} as never},
        'LoginForm',
      )
    })
    // any other session task cancels the pending one
    act(() => harness.api.removeAccount(passwordAccount()))
    release()
    await act(async () => {
      await pending
    })
    expect(harness.session().hasSession).toBe(false)
    expect(mockRevoke).toHaveBeenCalledWith(OAUTH_DID)
  })
})

describe('resumeSession', () => {
  it('resumes OAuth accounts from the OAuth store and password accounts from tokens', async () => {
    const oauth = oauthAccount()
    const password = passwordAccount()
    mockPersisted.session = {accounts: [oauth, password], currentAccount: oauth}
    const harness = renderProvider()
    mockResumeOAuth.mockResolvedValue({
      bundle: makeBundle(oauth),
      account: oauth,
    })
    mockPasswordResume.mockResolvedValue({
      bundle: makeBundle(password),
      account: password,
    })

    await act(async () => {
      await harness.api.resumeSession(oauth)
    })
    expect(mockResumeOAuth).toHaveBeenCalledTimes(1)
    expect(mockPasswordResume).not.toHaveBeenCalled()
    expect(harness.session().currentAccount?.did).toBe(OAUTH_DID)

    await act(async () => {
      await harness.api.resumeSession(password, true)
    })
    expect(mockPasswordResume).toHaveBeenCalledTimes(1)
    expect(mockResumeOAuth).toHaveBeenCalledTimes(1)
    expect(harness.session().currentAccount?.did).toBe(PASSWORD_DID)
    // both kinds stay in the account list
    expect(
      harness.session().accounts.find(a => a.did === OAUTH_DID)?.isOauthSession,
    ).toBe(true)
    expect(harness.session().accounts).toHaveLength(2)

    await act(async () => {
      await harness.api.resumeSession(oauth, true)
    })
    expect(mockResumeOAuth).toHaveBeenCalledTimes(2)
  })

  it('shows the account as signed out when its stored session is gone', async () => {
    const oauth = oauthAccount()
    mockPersisted.session = {accounts: [oauth], currentAccount: oauth}
    const harness = renderProvider()
    mockResumeOAuth.mockRejectedValue(new OAuthSessionGoneError('gone'))
    await act(async () => {
      await expect(harness.api.resumeSession(oauth)).rejects.toThrow('gone')
    })
    expect(harness.session().hasSession).toBe(false)
    const kept = harness.session().accounts.find(a => a.did === OAUTH_DID)
    expect(kept).toBeDefined()
    expect(kept?.isOauthSession).toBeUndefined()
    const persisted = mockWrite.mock.calls.at(-1)![1] as Schema['session']
    expect(persisted.accounts[0].isOauthSession).toBeUndefined()
  })

  it('reports whether the resume switched accounts', async () => {
    const oauth = oauthAccount()
    mockPersisted.session = {accounts: [oauth], currentAccount: undefined}
    const harness = renderProvider()
    mockResumeOAuth.mockResolvedValueOnce({
      bundle: makeBundle(oauth),
      account: oauth,
    })
    let switched: boolean | undefined
    await act(async () => {
      switched = await harness.api.resumeSession(oauth, true)
    })
    expect(switched).toBe(true)

    let resolveResume!: (value: unknown) => void
    mockResumeOAuth.mockReturnValueOnce(
      new Promise(resolve => {
        resolveResume = resolve
      }),
    )
    let superseded!: Promise<boolean>
    await act(async () => {
      superseded = harness.api.resumeSession(oauth, true)
      await Promise.resolve()
    })
    await loginWithOAuth(harness)
    await act(async () => {
      resolveResume({bundle: makeBundle(oauth), account: oauth})
      switched = await superseded
    })
    expect(switched).toBe(false)
  })

  it('keeps the replacement session marker when a superseded resume fails', async () => {
    const oauth = oauthAccount()
    mockPersisted.session = {accounts: [oauth], currentAccount: oauth}
    const harness = renderProvider()
    let rejectResume!: (e: unknown) => void
    mockResumeOAuth.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectResume = reject
      }),
    )
    let resume!: Promise<unknown>
    await act(async () => {
      resume = harness.api.resumeSession(oauth).catch(() => {})
      await Promise.resolve()
    })
    await loginWithOAuth(harness)
    await act(async () => {
      rejectResume(new OAuthSessionGoneError('gone'))
      await resume
    })
    expect(
      harness.session().accounts.find(a => a.did === OAUTH_DID)?.isOauthSession,
    ).toBe(true)
  })

  it('keeps the marker when the resume failed for another reason', async () => {
    const oauth = oauthAccount()
    mockPersisted.session = {accounts: [oauth], currentAccount: oauth}
    const harness = renderProvider()
    mockResumeOAuth.mockRejectedValue(new Error('offline'))
    await act(async () => {
      await expect(harness.api.resumeSession(oauth)).rejects.toThrow('offline')
    })
    expect(
      harness.session().accounts.find(a => a.did === OAUTH_DID)?.isOauthSession,
    ).toBe(true)
  })
})

describe('sign-out', () => {
  it('revokes the OAuth session once and keeps the account as signed out', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)
    act(() => harness.api.logoutCurrentAccount('Settings'))
    expect(mockRevoke).toHaveBeenCalledTimes(1)
    expect(mockRevoke).toHaveBeenCalledWith(OAUTH_DID)
    expect(harness.session().hasSession).toBe(false)
    const kept = harness.session().accounts.find(a => a.did === OAUTH_DID)
    expect(kept).toBeDefined()
    expect(kept?.isOauthSession).toBeUndefined()
  })
})

describe('session events', () => {
  it('logs out when the live OAuth bundle expires, once', async () => {
    const harness = renderProvider()
    const {bundle, onSessionChange} = await loginWithOAuth(harness)
    act(() => onSessionChange(bundle as never, OAUTH_DID, 'expired'))
    expect(harness.session().hasSession).toBe(false)
    expect(mockEmitSessionDropped).toHaveBeenCalledTimes(1)
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('ignores events from a replaced bundle', async () => {
    const harness = renderProvider()
    const {onSessionChange} = await loginWithOAuth(harness)
    const stale = makeBundle(oauthAccount())
    act(() => onSessionChange(stale as never, OAUTH_DID, 'expired'))
    expect(harness.session().hasSession).toBe(true)
    expect(mockEmitSessionDropped).not.toHaveBeenCalled()
  })
})

describe('refreshSession', () => {
  it('re-snapshots the OAuth account and persists it', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)
    const refreshed = oauthAccount({
      handle: 'alice2.northsky.social',
      emailConfirmed: true,
    })
    mockRefreshOAuth.mockResolvedValue(refreshed)
    let result: SessionAccount | undefined
    await act(async () => {
      result = await harness.api.refreshSession()
    })
    expect(result).toEqual(refreshed)
    expect(harness.session().currentAccount?.handle).toBe(
      'alice2.northsky.social',
    )
    expect(harness.session().currentAccount?.emailConfirmed).toBe(true)
    const persisted = mockWrite.mock.calls.at(-1)![1] as Schema['session']
    expect(persisted.accounts[0].handle).toBe('alice2.northsky.social')
  })

  it('rejects when the refresh fails', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)
    mockRefreshOAuth.mockRejectedValue(new Error('refresh failed'))
    await act(async () => {
      await expect(harness.api.refreshSession()).rejects.toThrow(
        'refresh failed',
      )
    })
  })
})

describe('cross-tab sync', () => {
  function receive(session: Schema['session']) {
    act(() => {
      mockPersistedListeners.at(-1)!(session)
    })
  }

  it('resumes a different OAuth account another tab made current', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)
    const other = oauthAccount({
      did: 'did:plc:otheroauth',
      handle: 'carol.northsky.social',
    })
    mockResumeOAuth.mockResolvedValue({
      bundle: makeBundle(other),
      account: other,
    })
    receive({
      accounts: [other, oauthAccount()],
      currentAccount: other,
    })
    await act(async () => {})
    expect(mockResumeOAuth).toHaveBeenCalledTimes(1)
  })

  it('does nothing when the same OAuth account is current in both tabs', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)
    const same = oauthAccount({handle: 'renamed.northsky.social'})
    receive({accounts: [same], currentAccount: same})
    await act(async () => {})
    expect(mockResumeOAuth).not.toHaveBeenCalled()
    expect(mockPasswordResume).not.toHaveBeenCalled()
    expect(harness.session().hasSession).toBe(true)
  })

  it('rebuilds with the new kind when the account switched kind in another tab', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)
    const asPassword: SessionAccount = {
      ...oauthAccount(),
      isOauthSession: undefined,
      refreshJwt: 'r',
      accessJwt: 'a',
    }
    mockPasswordResume.mockResolvedValue({
      bundle: makeBundle(asPassword),
      account: asPassword,
    })
    receive({accounts: [asPassword], currentAccount: asPassword})
    await act(async () => {})
    expect(mockPasswordResume).toHaveBeenCalledTimes(1)
  })

  it('retries the kind change on a later broadcast when the first resume never finished', async () => {
    const harness = renderProvider()
    await loginWithOAuth(harness)
    const asPassword: SessionAccount = {
      ...oauthAccount(),
      isOauthSession: undefined,
      refreshJwt: 'r',
      accessJwt: 'a',
    }
    mockPasswordResume.mockReturnValue(new Promise(() => {}))
    receive({accounts: [asPassword], currentAccount: asPassword})
    await act(async () => {})
    receive({accounts: [asPassword], currentAccount: asPassword})
    await act(async () => {})
    expect(mockPasswordResume).toHaveBeenCalledTimes(2)
  })
})
