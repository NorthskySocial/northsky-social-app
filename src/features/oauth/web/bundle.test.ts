import {type Agent} from '@atproto/lex'
import {TokenRefreshError} from '@atproto/oauth-client'
import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {disposeBundle} from '#/state/session/session-core'
import {com} from '#/lexicons'
import {OAuthScopeRefusedError, OAuthSessionGoneError} from '../errors'
import {
  createOAuthSessionBundle,
  refreshOAuthAccount,
  resumeOAuthSessionBundle,
} from './bundle'
import {grantedScopeFor} from './scopeFixtures'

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
jest.mock('#/state/events', () => ({
  emitNetworkConfirmed: jest.fn(),
  emitNetworkLost: jest.fn(),
}))
jest.mock('#/ageAssurance/data', () => ({
  prefetchAgeAssuranceServerData: () => Promise.resolve(),
}))
jest.mock('#/analytics', () => ({
  features: {refresh: () => Promise.resolve()},
}))
jest.mock('#/state/session/moderation', () => ({
  configureModerationForAccount: () => {},
  configureModerationForGuest: () => {},
}))

let capturedDeletedHandler: ((did: string, cause: unknown) => void) | undefined
const mockRestore =
  jest.fn<(did: string, refresh: boolean) => Promise<unknown>>()
jest.mock('./client', () => ({
  getOAuthClient: () => ({restore: mockRestore}),
  setSessionDeletedHandler: (handler: typeof capturedDeletedHandler) => {
    capturedDeletedHandler = handler
  },
}))

const GRANTED_SCOPE = grantedScopeFor()
const DID = 'did:plc:abcdefghijklmnopqrstuvwx'

type FakeOptions = {
  issuer?: string
  scope?: string
  aud?: string
  getSessionBody?: object
  fetchHandler?: (path: string) => Promise<Response>
}

function jsonResponse(body: object, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  })
}

function fakeSession(options: FakeOptions = {}) {
  const {
    issuer = 'https://northsky.social',
    scope = GRANTED_SCOPE,
    aud = 'https://pds.northsky.social',
    getSessionBody = {
      did: DID,
      handle: 'alice.northsky.social',
      email: 'alice@example.com',
      emailConfirmed: true,
      active: true,
    },
  } = options
  return {
    did: DID,
    serverMetadata: {issuer},
    getTokenInfo: jest.fn((_refresh?: boolean) =>
      Promise.resolve({scope, aud, iss: issuer}),
    ),
    signOut: jest.fn(() => Promise.resolve()),
    fetchHandler: jest.fn(
      options.fetchHandler ??
        (() => Promise.resolve(jsonResponse(getSessionBody))),
    ),
  }
}

/*
 * The lex client exposes its agent; going through it keeps the test at the
 * transport boundary instead of the lex call machinery.
 */
const fetchHandlerOf = (client: unknown) =>
  (client as {agent: Agent}).agent.fetchHandler

const asSession = (s: ReturnType<typeof fakeSession>) =>
  s as unknown as Parameters<typeof createOAuthSessionBundle>[0]

beforeEach(() => {
  mockWarn.mockClear()
  capturedDeletedHandler = undefined
})

describe('createOAuthSessionBundle', () => {
  it('routes the appview from the issuer, as for password sessions', async () => {
    const {bundle} = await createOAuthSessionBundle(
      asSession(fakeSession()),
      jest.fn(),
      'login',
    )
    expect(bundle.appview.did).toBe('did:web:api.blacksky.community')
    expect(bundle.service.href).toBe('https://northsky.social/')

    const other = await createOAuthSessionBundle(
      asSession(fakeSession({issuer: 'https://bsky.social'})),
      jest.fn(),
      'login',
    )
    expect(other.bundle.appview.did).toBe('did:web:api.bsky.app')
  })

  it('snapshots the account without tokens', async () => {
    const {account} = await createOAuthSessionBundle(
      asSession(fakeSession()),
      jest.fn(),
      'login',
    )
    expect(account).toMatchObject({
      did: DID,
      handle: 'alice.northsky.social',
      email: 'alice@example.com',
      isOauthSession: true,
      pdsUrl: 'https://pds.northsky.social/',
      service: 'https://northsky.social/',
      signupQueued: false,
    })
    expect(account.accessJwt).toBeUndefined()
    expect(account.refreshJwt).toBeUndefined()
  })

  it('works without the optional email permission', async () => {
    const {account} = await createOAuthSessionBundle(
      asSession(
        fakeSession({
          scope: GRANTED_SCOPE.replace('account:email?action=manage', ''),
          getSessionBody: {did: DID, handle: 'alice.northsky.social'},
        }),
      ),
      jest.fn(),
      'login',
    )
    expect(account.email).toBeUndefined()
    expect(account.emailConfirmed).toBe(false)
  })

  it.each([
    ['a missing required scope', GRANTED_SCOPE.replace('identity:handle', '')],
    ['a transition scope', `${GRANTED_SCOPE} transition:generic`],
  ])('refuses %s and leaves no session', async (_name, scope) => {
    const session = fakeSession({scope})
    await expect(
      createOAuthSessionBundle(asSession(session), jest.fn(), 'login'),
    ).rejects.toBeInstanceOf(OAuthScopeRefusedError)
    expect(session.signOut).toHaveBeenCalledTimes(1)
  })

  it('kills the bundle it refused', async () => {
    const session = fakeSession({scope: 'atproto'})
    let error: unknown
    try {
      await createOAuthSessionBundle(asSession(session), jest.fn(), 'login')
    } catch (e) {
      error = e
    }
    expect((error as OAuthScopeRefusedError).missing.length).toBeGreaterThan(0)
    expect(session.fetchHandler).not.toHaveBeenCalled()
  })

  it('accepts a grant with reordered rpc parameters', async () => {
    const rpc = GRANTED_SCOPE.split(' ').find(e => e.startsWith('rpc?'))!
    const reordered = `rpc?${rpc.slice(4).split('&').reverse().join('&')}`
    await expect(
      createOAuthSessionBundle(
        asSession(fakeSession({scope: GRANTED_SCOPE.replace(rpc, reordered)})),
        jest.fn(),
        'login',
      ),
    ).resolves.toBeDefined()
  })

  it('stops using the session after it is disposed', async () => {
    const session = fakeSession()
    const {bundle} = await createOAuthSessionBundle(
      asSession(session),
      jest.fn(),
      'login',
    )
    disposeBundle(bundle)
    session.fetchHandler.mockClear()
    await expect(
      bundle.pdsClient.call(com.atproto.server.getSession, {}),
    ).rejects.toThrow('session disposed')
    expect(session.fetchHandler).not.toHaveBeenCalled()
  })
})

describe('scope refusal logging', () => {
  const scopeMissing = {
    error: 'ScopeMissingError',
    message:
      'Missing required scope "rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app#bsky_appview"',
  }

  async function bundleWith(handler: (path: string) => Promise<Response>) {
    let calls = 0
    const session = fakeSession({
      fetchHandler: path => {
        calls++
        return calls === 1
          ? Promise.resolve(
              jsonResponse({did: DID, handle: 'alice.northsky.social'}),
            )
          : handler(path)
      },
    })
    const {bundle} = await createOAuthSessionBundle(
      asSession(session),
      jest.fn(),
      'login',
    )
    return bundle
  }

  it('logs the scope name and method once, and passes the response through', async () => {
    const bundle = await bundleWith(() =>
      Promise.resolve(jsonResponse(scopeMissing, 403)),
    )
    const response = await fetchHandlerOf(bundle.appviewClient)(
      '/xrpc/app.bsky.feed.getTimeline',
      {},
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual(scopeMissing)
    const warns = mockWarn.mock.calls.filter(
      c => c[0] === 'oauth: scope missing',
    )
    expect(warns).toHaveLength(1)
    expect(warns[0][1]).toEqual({
      scope: 'rpc:app.bsky.feed.getTimeline?aud=did:[redacted]#bsky_appview',
      lxm: 'app.bsky.feed.getTimeline',
    })
  })

  it('logs nothing for another 403 and never clones a 200', async () => {
    const ok = jsonResponse({})
    const cloneSpy = jest.spyOn(ok, 'clone')
    const bundle = await bundleWith(() => Promise.resolve(ok))
    await fetchHandlerOf(bundle.appviewClient)('/xrpc/x', {})
    expect(cloneSpy).not.toHaveBeenCalled()

    const forbidden = await bundleWith(() =>
      Promise.resolve(jsonResponse({error: 'Forbidden'}, 403)),
    )
    await fetchHandlerOf(forbidden.appviewClient)('/xrpc/x', {})
    expect(
      mockWarn.mock.calls.filter(c => c[0] === 'oauth: scope missing'),
    ).toHaveLength(0)
  })
})

describe('account snapshot', () => {
  it('pairs the account with the audience the request left in the token', async () => {
    let aud = 'https://old-pds.northsky.social'
    const session = fakeSession({
      fetchHandler: () => {
        aud = 'https://new-pds.northsky.social' // the request refreshed the token
        return Promise.resolve(
          jsonResponse({did: DID, handle: 'alice.northsky.social'}),
        )
      },
    })
    session.getTokenInfo.mockImplementation(() =>
      Promise.resolve({
        scope: GRANTED_SCOPE,
        aud,
        iss: 'https://northsky.social',
      }),
    )
    const {account} = await createOAuthSessionBundle(
      asSession(session),
      jest.fn(),
      'login',
    )
    expect(account.pdsUrl).toBe('https://new-pds.northsky.social/')
  })
})

describe('session deletion', () => {
  it('fails to prepare a bundle whose session was deleted meanwhile', async () => {
    const onSessionChange = jest.fn()
    const session = fakeSession({
      fetchHandler: () => {
        capturedDeletedHandler!(DID, new Error('revoked'))
        return Promise.resolve(
          jsonResponse({did: DID, handle: 'alice.northsky.social'}),
        )
      },
    })
    await expect(
      createOAuthSessionBundle(asSession(session), onSessionChange, 'login'),
    ).rejects.toThrow('revoked')
    expect(onSessionChange).not.toHaveBeenCalled()
  })

  it('reports an expired session once, and not after disposal', async () => {
    const onSessionChange = jest.fn()
    const {bundle} = await createOAuthSessionBundle(
      asSession(fakeSession()),
      onSessionChange,
      'login',
    )
    capturedDeletedHandler!(DID, new Error('revoked'))
    expect(onSessionChange).toHaveBeenCalledTimes(1)
    expect(onSessionChange).toHaveBeenCalledWith(bundle, DID, 'expired')

    disposeBundle(bundle)
    capturedDeletedHandler!(DID, new Error('revoked'))
    expect(onSessionChange).toHaveBeenCalledTimes(1)
  })
})

describe('resume mode', () => {
  const stored = {
    service: 'https://northsky.social/',
    did: DID,
    handle: 'stored.northsky.social',
    isOauthSession: true,
  } as const

  it('keeps the stored account when the server cannot be reached', async () => {
    const session = fakeSession({
      fetchHandler: () => Promise.reject(new TypeError('Failed to fetch')),
    })
    const {account} = await createOAuthSessionBundle(
      asSession(session),
      jest.fn(),
      'resume',
      stored,
    )
    expect(account).toBe(stored)
  })

  it('fails when the session is gone', async () => {
    const session = fakeSession({
      fetchHandler: () =>
        Promise.reject(new TokenRefreshError(DID, 'refresh refused')),
    })
    await expect(
      createOAuthSessionBundle(asSession(session), jest.fn(), 'resume', stored),
    ).rejects.toThrow()
  })
})

describe('resumeOAuthSessionBundle', () => {
  const stored = {
    service: 'https://northsky.social/',
    did: DID,
    handle: 'stored.northsky.social',
    isOauthSession: true,
  } as const

  it('reports a dead session with a sanitized, fork-owned error', async () => {
    mockRestore.mockRejectedValue(
      new TokenRefreshError(DID, `refresh refused for ${DID}`),
    )
    const error: unknown = await resumeOAuthSessionBundle(
      stored,
      jest.fn(),
    ).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(OAuthSessionGoneError)
    const {message} = error as Error
    expect(message).not.toContain(DID)
    expect(JSON.stringify(error)).not.toContain(DID)
    expect((error as {cause?: unknown}).cause).toBeUndefined()
    expect((error as {sub?: unknown}).sub).toBeUndefined()
  })

  it('does not call another failure a dead session', async () => {
    mockRestore.mockRejectedValue(new TypeError('Failed to fetch'))
    const error: unknown = await resumeOAuthSessionBundle(
      stored,
      jest.fn(),
    ).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(OAuthSessionGoneError)
  })
})

describe('refreshOAuthAccount', () => {
  it('refreshes the token and re-reads the account', async () => {
    const session = fakeSession()
    const {bundle} = await createOAuthSessionBundle(
      asSession(session),
      jest.fn(),
      'login',
    )
    session.getTokenInfo.mockClear()
    const account = await refreshOAuthAccount(bundle)
    expect(session.getTokenInfo).toHaveBeenCalledWith(true)
    expect(account.handle).toBe('alice.northsky.social')
  })
})
