/* oxlint-disable import/no-nodejs-modules */
import {webcrypto} from 'node:crypto'

import {
  AuthMethodUnsatisfiableError,
  Keyset,
  TokenInvalidError,
  TokenRefreshError,
  TokenRevokedError,
} from '@atproto/oauth-client'
import {afterEach, beforeAll, describe, expect, it, jest} from '@jest/globals'

import {type PublicJwk} from '../config'
import worker from '../worker'
import {RemoteAssertionKey} from './remoteKey'

// The Worker runs on Node's WebCrypto, not the jest sandbox's.
Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  configurable: true,
})

const CLIENT_ID = 'https://client.example/oauth-client-metadata.json'
const ORIGIN = 'https://client.example'
const WORKER_URL = 'https://worker.example/sign'
const ISSUER = 'https://as.example'

let publicJwk: PublicJwk
let publicKey: webcrypto.CryptoKey
let privateJwk: string

beforeAll(async () => {
  const pair = await webcrypto.subtle.generateKey(
    {name: 'ECDSA', namedCurve: 'P-256'},
    true,
    ['sign', 'verify'],
  )
  const kid = 'test-remote-key'
  const priv = await webcrypto.subtle.exportKey('jwk', pair.privateKey)
  const pub = await webcrypto.subtle.exportKey('jwk', pair.publicKey)
  privateJwk = JSON.stringify({...priv, kid})
  publicJwk = {...pub, kid, alg: 'ES256', use: 'sig'} as PublicJwk
  publicKey = pair.publicKey
})

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

const claims = {iss: CLIENT_ID, sub: CLIENT_ID, aud: ISSUER}
const header = {alg: 'ES256'} as never

function mockFetch(
  impl: (url: string, init: RequestInit) => Promise<Response>,
) {
  const fn = jest.fn((url: unknown, init?: RequestInit) =>
    impl(String(url), init ?? {}),
  )
  globalThis.fetch = fn
  return fn
}

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: {'content-type': 'application/json'},
    }),
  )
}

describe('RemoteAssertionKey', () => {
  it('is selected for signing although it holds no private key', () => {
    const key = new RemoteAssertionKey(publicJwk, () => WORKER_URL)
    expect(key.isPrivate).toBe(true)
    expect(key.kid).toBe('test-remote-key')
    const keyset = new Keyset([key])
    expect(
      keyset.findPrivateKey({usage: 'sign', alg: ['ES256'], kid: key.kid}).key,
    ).toBe(key)
    expect(JSON.stringify(key.jwk)).not.toContain('"d"')
  })

  it('posts only iss, sub and aud, to the URL it has at that moment', async () => {
    let url: string | undefined = 'https://first.example/sign'
    const key = new RemoteAssertionKey(publicJwk, () => url)
    const fetchMock = mockFetch(() => json({jws: 'a.b.c'}))

    await expect(
      key.createJwt(header, {
        ...claims,
        jti: 'x',
        iat: 1,
        exp: 2,
        extra: 'y',
      } as never),
    ).resolves.toBe('a.b.c')
    url = 'https://second.example/sign'
    await key.createJwt(header, claims as never)

    expect(fetchMock.mock.calls.map(c => String(c[0]))).toEqual([
      'https://first.example/sign',
      'https://second.example/sign',
    ])
    for (const [, init] of fetchMock.mock.calls) {
      expect(JSON.parse(init?.body as string)).toEqual(claims)
    }
  })

  describe.each([
    ['a non-200 answer', () => json({error: 'nope'}, 403), 'answered 403'],
    ['a missing jws', () => json({}), 'no jws'],
    [
      'a network error',
      () => Promise.reject(new TypeError('offline')),
      'unreachable',
    ],
  ])('with %s', (_name, impl, message) => {
    it('throws a plain error that cannot end the session', async () => {
      const key = new RemoteAssertionKey(publicJwk, () => WORKER_URL)
      mockFetch(impl)
      const error: unknown = await key
        .createJwt(header, claims as never)
        .catch((e: unknown) => e)
      expect((error as Error).message).toContain(message)
      for (const fatal of [
        TokenRefreshError,
        TokenRevokedError,
        TokenInvalidError,
        AuthMethodUnsatisfiableError,
      ]) {
        expect(error).not.toBeInstanceOf(fatal)
      }
    })
  })

  it('gives up on a Worker that stalls, with a plain error', async () => {
    jest.useFakeTimers()
    try {
      const key = new RemoteAssertionKey(publicJwk, () => WORKER_URL)
      mockFetch(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          }),
      )
      const pending = key
        .createJwt(header, claims as never)
        .catch((e: unknown) => e)
      await jest.advanceTimersByTimeAsync(10_000)
      const error = await pending
      expect((error as Error).message).toContain('timed out')
      expect(error).not.toBeInstanceOf(TokenRefreshError)
      expect(error).not.toBeInstanceOf(AuthMethodUnsatisfiableError)
    } finally {
      jest.useRealTimers()
    }
  })

  it('throws a plain error when no URL is configured, without calling fetch', async () => {
    const key = new RemoteAssertionKey(publicJwk, () => undefined)
    const fetchMock = mockFetch(() => json({jws: 'a.b.c'}))
    const error: unknown = await key
      .createJwt(header, claims as never)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(AuthMethodUnsatisfiableError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('gets a verifiable assertion from the Worker handler', async () => {
    const key = new RemoteAssertionKey(publicJwk, () => WORKER_URL)
    mockFetch((url, init) =>
      worker.fetch(
        new Request(url, {
          ...init,
          headers: {...(init.headers as object), origin: ORIGIN},
        }),
        {
          CLIENT_ID,
          ALLOWED_ORIGIN: ORIGIN,
          OAUTH_PRIVATE_JWK: privateJwk,
        },
      ),
    )
    const jws = await key.createJwt(header, claims as never)
    const [head, payload, signature] = jws.split('.')
    const decode = (part: string) =>
      JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<
        string,
        unknown
      >
    expect(decode(head)).toEqual({
      alg: 'ES256',
      kid: 'test-remote-key',
      typ: 'JWT',
    })
    expect(decode(payload)).toMatchObject(claims)
    expect(
      await webcrypto.subtle.verify(
        {name: 'ECDSA', hash: 'SHA-256'},
        publicKey,
        Buffer.from(signature, 'base64url'),
        new TextEncoder().encode(`${head}.${payload}`),
      ),
    ).toBe(true)
  })
})
