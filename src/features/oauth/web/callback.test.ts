import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {type SessionApiContext} from '#/state/session/types'
import {type OAuthScopeRefusedError} from '../errors'

const mockWarn = jest.fn()
jest.mock('#/logger', () => {
  const logger = {
    error: () => {},
    warn: (...args: unknown[]) => mockWarn(...args),
    info: () => {},
    log: () => {},
    debug: () => {},
  }
  return {
    logger,
    Logger: {
      create: () => logger,
      Context: new Proxy({}, {get: (_t, key) => String(key)}),
      Level: {},
    },
  }
})

const mockCallback = jest.fn<(params: URLSearchParams) => Promise<unknown>>()
const mockRevoke = jest.fn<(did: string) => Promise<void>>(() =>
  Promise.resolve(),
)
let mockAvailable = true
jest.mock('./client', () => ({
  getOAuthClient: () => ({callback: mockCallback}),
  isOAuthAvailable: () => mockAvailable,
  revokeOAuthSession: (did: string) => mockRevoke(did),
}))

let mockPersistedAccounts: {did: string; isOauthSession?: boolean}[] = []
jest.mock('#/state/persisted', () => ({
  get: () => ({accounts: mockPersistedAccounts}),
}))

type Callback = typeof import('./callback')

type Login = SessionApiContext['login']
const okLogin = () => jest.fn<Login>(() => Promise.resolve())

const replaceState = jest.fn()
const replace = jest.fn()

function setUrl(url: string, {framed = false} = {}) {
  const parsed = new URL(url)
  const self = {}
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      self,
      top: framed ? {} : self,
      location: {
        href: parsed.href,
        hostname: parsed.hostname,
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
        replace,
      },
      history: {replaceState},
    },
  })
}

/*
 * Both the captured parameters and the shared promise are module state, so
 * every test loads a fresh copy.
 */
function load(): {callback: Callback; notice: typeof import('../notice')} {
  jest.resetModules()
  return {
    callback: require('./callback'),
    notice: require('../notice'),
  }
}

const SECRETS = ['CODE-SECRET', 'STATE-SECRET', 'https://iss.secret.example']
const callbackUrl = (extra = '') =>
  `http://127.0.0.1:8081/#state=STATE-SECRET&code=CODE-SECRET&iss=${encodeURIComponent(SECRETS[2])}${extra}`

beforeEach(() => {
  jest.clearAllMocks()
  mockAvailable = true
  mockPersistedAccounts = []
})

describe('prepareOAuthLaunch', () => {
  it('removes the callback from the URL before anything is awaited', () => {
    setUrl(callbackUrl())
    load().callback.prepareOAuthLaunch()
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
  })

  /*
   * The web signup captcha loads the app in a same-origin iframe and reads
   * its own ?state=&code= query from it; the app must not take that away.
   */
  it('never touches a query string', () => {
    setUrl('http://127.0.0.1:8081/?state=x&code=y')
    const {callback} = load()
    callback.prepareOAuthLaunch()
    expect(replaceState).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    return expect(callback.finishOAuthSignIn(okLogin())).resolves.toBe(false)
  })

  it('ignores a fragment without iss', () => {
    setUrl('http://127.0.0.1:8081/#state=x&code=y')
    load().callback.prepareOAuthLaunch()
    expect(replaceState).not.toHaveBeenCalled()
  })

  it('does nothing inside a frame, not even the localhost redirect', async () => {
    setUrl(callbackUrl(), {framed: true})
    const {callback} = load()
    callback.prepareOAuthLaunch()
    expect(replaceState).not.toHaveBeenCalled()
    await expect(callback.finishOAuthSignIn(okLogin())).resolves.toBe(false)

    setUrl('http://localhost:8081/', {framed: true})
    load().callback.prepareOAuthLaunch()
    expect(replace).not.toHaveBeenCalled()
  })

  it('does nothing when OAuth is unavailable', async () => {
    mockAvailable = false
    setUrl(callbackUrl())
    const {callback} = load()
    callback.prepareOAuthLaunch()
    expect(replaceState).not.toHaveBeenCalled()
    await expect(callback.finishOAuthSignIn(okLogin())).resolves.toBe(false)
    expect(mockCallback).not.toHaveBeenCalled()
  })

  it('leaves a URL without a callback alone', () => {
    setUrl('http://127.0.0.1:8081/profile/x?y=1#z')
    load().callback.prepareOAuthLaunch()
    expect(replaceState).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('moves localhost to the loopback IP, keeping path, query and fragment', () => {
    setUrl('http://localhost:8081/x?y#z')
    load().callback.prepareOAuthLaunch()
    expect(replace).toHaveBeenCalledWith('http://127.0.0.1:8081/x?y#z')
  })

  it('moves the IPv6 loopback to the loopback IP too', () => {
    setUrl('http://[::1]:8081/x?y#z')
    load().callback.prepareOAuthLaunch()
    expect(replace).toHaveBeenCalledWith('http://127.0.0.1:8081/x?y#z')
  })
})

describe('finishOAuthSignIn', () => {
  const session = {did: 'did:plc:abc'}

  it('resolves false without a callback and does not call the client', async () => {
    setUrl('http://127.0.0.1:8081/')
    const {callback} = load()
    callback.prepareOAuthLaunch()
    await expect(callback.finishOAuthSignIn(okLogin())).resolves.toBe(false)
    expect(mockCallback).not.toHaveBeenCalled()
  })

  it('exchanges the code once even when asked twice', async () => {
    setUrl(callbackUrl())
    const {callback} = load()
    callback.prepareOAuthLaunch()
    let release!: () => void
    mockCallback.mockImplementation(
      () =>
        new Promise(resolve => {
          release = () => resolve({session, state: undefined})
        }),
    )
    const login = okLogin()
    const first = callback.finishOAuthSignIn(login)
    const second = callback.finishOAuthSignIn(login)
    release()
    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
    expect(mockCallback).toHaveBeenCalledTimes(1)
    expect(login).toHaveBeenCalledTimes(1)
    expect(login).toHaveBeenCalledWith(
      {
        service: '',
        identifier: '',
        password: '',
        oauthSession: session as never,
      },
      'LoginForm',
    )
  })

  it('returns to the page the sign-in started from, and only a safe one', async () => {
    for (const [returnTo, expected] of [
      ['/profile/a/post/b', '/profile/a/post/b'],
      ['//evil.example', undefined],
    ] as const) {
      replaceState.mockClear()
      setUrl(callbackUrl())
      const {callback} = load()
      callback.prepareOAuthLaunch()
      replaceState.mockClear()
      mockCallback.mockResolvedValue({
        session,
        state: JSON.stringify({returnTo}),
      })
      await callback.finishOAuthSignIn(okLogin())
      if (expected) {
        expect(replaceState).toHaveBeenCalledWith(null, '', expected)
      } else {
        expect(replaceState).not.toHaveBeenCalled()
      }
    }
  })

  it('revokes the stored session when login fails, unless an account owns it', async () => {
    for (const [accounts, revoked] of [
      [[], 1],
      [[{did: session.did, isOauthSession: true}], 0],
    ] as const) {
      mockRevoke.mockClear()
      mockPersistedAccounts = [...accounts]
      setUrl(callbackUrl())
      const {callback} = load()
      callback.prepareOAuthLaunch()
      mockCallback.mockResolvedValue({session, state: undefined})
      const login = jest.fn<Login>(() => Promise.reject(new Error('boom')))
      await expect(callback.finishOAuthSignIn(login)).resolves.toBe(false)
      expect(mockRevoke).toHaveBeenCalledTimes(revoked)
    }
  })

  it('records a denied sign-in', async () => {
    setUrl(
      'http://127.0.0.1:8081/#state=STATE-SECRET&iss=https%3A%2F%2Fiss.example&error=access_denied',
    )
    const {callback, notice} = load()
    callback.prepareOAuthLaunch()
    mockCallback.mockRejectedValue(new Error('denied'))
    await expect(callback.finishOAuthSignIn(okLogin())).resolves.toBe(false)
    expect(notice.peekSignInNotice()).toEqual({kind: 'denied'})
  })

  it('records a refused scope when login rejects with OAuthScopeRefusedError', async () => {
    setUrl(callbackUrl())
    const {callback, notice} = load()
    callback.prepareOAuthLaunch()
    mockCallback.mockResolvedValue({session, state: undefined})
    // the error class is module state too, so use the one loaded with the code
    const {OAuthScopeRefusedError: Refused} = require('../errors') as {
      OAuthScopeRefusedError: typeof OAuthScopeRefusedError
    }
    const login = jest.fn<Login>(() =>
      Promise.reject(new Refused(['identity:handle'])),
    )
    await expect(callback.finishOAuthSignIn(login)).resolves.toBe(false)
    expect(notice.peekSignInNotice()).toEqual({kind: 'scope-refused'})
    // the session was already signed out; no second revoke
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('records a generic failure and logs none of the callback values', async () => {
    setUrl(callbackUrl())
    const {callback, notice} = load()
    callback.prepareOAuthLaunch()
    mockCallback.mockRejectedValue(
      new Error(
        `Unknown authorization session "STATE-SECRET" code=CODE-SECRET at ${SECRETS[2]}/cb?code=CODE-SECRET`,
      ),
    )
    await callback.finishOAuthSignIn(okLogin())
    expect(notice.peekSignInNotice()).toEqual({kind: 'failed'})
    const logged = JSON.stringify(mockWarn.mock.calls)
    expect(mockWarn).toHaveBeenCalled()
    expect(logged).not.toContain('CODE-SECRET')
    expect(logged).not.toContain('STATE-SECRET')
  })
})
