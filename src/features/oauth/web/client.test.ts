import {networkAwareFetch} from '#/state/session/network'
import {OAUTH_SCOPE} from '../config'
import {sessionFetch} from './client'

const mockAuthorize = jest.fn()
const mockRevoke = jest.fn()
const constructed: unknown[] = []

jest.mock('@atproto/oauth-client', () => ({
  ...jest.requireActual('@atproto/oauth-client'),
  OAuthClient: jest.fn().mockImplementation((options: unknown) => {
    constructed.push(options)
    return {authorize: mockAuthorize, revoke: mockRevoke}
  }),
}))
jest.mock('#/state/session/network', () => ({networkAwareFetch: jest.fn()}))
jest.mock('./stores', () => ({
  createOAuthStateStore: () => ({}),
  createOAuthSessionStore: () => ({}),
}))
jest.mock('./runtime', () => ({createOAuthRuntime: () => ({})}))
let mockRuntimeConfig: {assertionUrl: string} | undefined
jest.mock('../runtimeConfig', () => ({
  getOAuthRuntimeConfig: () => mockRuntimeConfig,
}))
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

const assign = jest.fn()

function setLocation(origin: {
  protocol: string
  hostname: string
  port?: string
  pathname?: string
}) {
  Object.defineProperty(globalThis, 'window', {
    value: {location: {port: '', pathname: '/', assign, ...origin}},
    configurable: true,
  })
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'indexedDB', {
    value: {},
    configurable: true,
  })
  Object.defineProperty(globalThis, 'crypto', {
    value: {subtle: {}},
    configurable: true,
  })
})

beforeEach(() => {
  jest.clearAllMocks()
  constructed.length = 0
  jest.resetModules()
})

// Each test needs a fresh module because the client is a lazy singleton.
function freshClientModule(): typeof import('./client') {
  return require('./client')
}

describe('sessionFetch', () => {
  const realFetch = globalThis.fetch
  beforeEach(() => {
    globalThis.fetch = jest.fn().mockResolvedValue({}) as never
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('uses the reachability-reporting fetch only with an Authorization header', async () => {
    await sessionFetch('https://pds.example/x')
    expect(networkAwareFetch).not.toHaveBeenCalled()
    await sessionFetch('https://pds.example/x', {
      headers: {Authorization: 'DPoP t'},
    })
    await sessionFetch('https://pds.example/x', {
      headers: new Headers({authorization: 'DPoP t'}),
    })
    expect(networkAwareFetch).toHaveBeenCalledTimes(2)
  })

  it('looks at the headers of a Request input', async () => {
    const request = new Request('https://pds.example/x', {
      headers: {authorization: 'DPoP t'},
    })
    await sessionFetch(request)
    expect(networkAwareFetch).toHaveBeenCalledTimes(1)
  })
})

describe('loopback environment', () => {
  beforeEach(() => {
    setLocation({protocol: 'http:', hostname: '127.0.0.1', port: '8081'})
  })

  it('starts sign-in with the shared scope and a trimmed handle', async () => {
    mockAuthorize.mockResolvedValue(new URL('https://pds.example/authorize'))
    const mod = freshClientModule()
    void mod.startOAuthSignIn(' @alice.northsky.social ')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(mockAuthorize).toHaveBeenCalledWith('alice.northsky.social', {
      scope: OAUTH_SCOPE,
    })
    expect(assign).toHaveBeenCalledWith('https://pds.example/authorize')
  })

  it('carries the current page and the prompt', async () => {
    setLocation({
      protocol: 'http:',
      hostname: '127.0.0.1',
      port: '8081',
      pathname: '/profile/a',
    })
    mockAuthorize.mockResolvedValue(new URL('https://pds.example/authorize'))
    const mod = freshClientModule()
    void mod.startOAuthSignIn('did:plc:abc', {prompt: 'consent'})
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(mockAuthorize).toHaveBeenCalledWith('did:plc:abc', {
      scope: OAUTH_SCOPE,
      state: JSON.stringify({returnTo: '/profile/a'}),
      prompt: 'consent',
    })
  })

  it('rethrows an authorize failure unchanged', async () => {
    const failure = new Error('nope')
    mockAuthorize.mockRejectedValue(failure)
    await expect(freshClientModule().startOAuthSignIn('a.b')).rejects.toBe(
      failure,
    )
  })

  it('revoke never throws', async () => {
    mockRevoke.mockRejectedValue(new Error('network'))
    await expect(
      freshClientModule().revokeOAuthSession('did:plc:abc'),
    ).resolves.toBeUndefined()
    expect(mockRevoke).toHaveBeenCalledWith('did:plc:abc')
  })

  it('builds the client once with a public loopback client', () => {
    const mod = freshClientModule()
    expect(mod.isOAuthAvailable()).toBe(true)
    mod.getOAuthClient()
    mod.getOAuthClient()
    expect(constructed).toHaveLength(1)
    expect(constructed[0]).toMatchObject({
      responseMode: 'fragment',
      clientMetadata: {token_endpoint_auth_method: 'none', scope: OAUTH_SCOPE},
    })
  })
})

describe('disabled environment', () => {
  it('rejects without constructing a client', async () => {
    setLocation({protocol: 'https:', hostname: 'staging.northsky.app'})
    const mod = freshClientModule()
    expect(mod.isOAuthAvailable()).toBe(false)
    await expect(mod.startOAuthSignIn('alice.example')).rejects.toMatchObject({
      name: 'OAuthUnavailableError',
    })
    expect(constructed).toHaveLength(0)
  })
})

describe('confidential environment', () => {
  const production = {protocol: 'https:', hostname: 'northsky.app'}

  it('is unavailable without runtime config: no client, no network, one warning', async () => {
    mockRuntimeConfig = undefined
    setLocation(production)
    const fetchSpy = jest.fn()
    const realFetch = globalThis.fetch
    globalThis.fetch = fetchSpy
    try {
      const mod = freshClientModule()
      expect(mod.isOAuthAvailable()).toBe(false)
      expect(mod.isOAuthAvailable()).toBe(false)
      await expect(mod.startOAuthSignIn('alice.example')).rejects.toMatchObject(
        {name: 'OAuthUnavailableError'},
      )
      expect(constructed).toHaveLength(0)
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(
        (mockWarn.mock.calls as unknown[][]).filter(
          c => c[0] === 'oauth: runtime configuration missing',
        ),
      ).toHaveLength(1)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('builds a private_key_jwt client with the remote key once configured', () => {
    mockRuntimeConfig = {assertionUrl: 'https://worker.example/sign'}
    setLocation(production)
    const mod = freshClientModule()
    expect(mod.isOAuthAvailable()).toBe(true)
    mod.getOAuthClient()
    const options = constructed[0] as {
      clientMetadata: {client_id: string; token_endpoint_auth_method: string}
      keyset: {isPrivate: boolean; kid?: string}[]
    }
    expect(options.clientMetadata.client_id).toBe(
      'https://northsky.app/oauth-client-metadata.json',
    )
    expect(options.clientMetadata.token_endpoint_auth_method).toBe(
      'private_key_jwt',
    )
    expect(options.keyset).toHaveLength(1)
    expect(options.keyset.at(0)?.isPrivate).toBe(true)
  })
})
