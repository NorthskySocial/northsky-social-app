/* oxlint-disable import/no-nodejs-modules */
import {webcrypto} from 'node:crypto'

import {WebcryptoKey} from '@atproto/jwk-webcrypto'
import {
  OAuthClient,
  type RuntimeImplementation,
  type SessionStore,
  type StateStore,
} from '@atproto/oauth-client'
import {afterEach, beforeAll, describe, expect, it, jest} from '@jest/globals'

import {
  buildConfidentialClientMetadata,
  OAUTH_CLIENT_ID,
  OAUTH_SCOPE,
  type PublicJwk,
} from '../config'
import {RemoteAssertionKey} from './remoteKey'

/*
 * The public-API check that the remote key works with this version of the
 * library: a real OAuthClient, started against fake servers, must put the JWS
 * the (mocked) Worker returned into the pushed authorization request.
 */

// jest's moduleNameMapper has no entry for this subpath; point it at the file.
jest.mock(
  'multiformats/bases/base64',
  () =>
    jest.requireActual(
      `${process.cwd()}/node_modules/multiformats/dist/src/bases/base64.js`,
    ),
  {virtual: true},
)

Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  configurable: true,
})

const ISSUER = 'https://as.example'
const WORKER_URL = 'https://worker.example/sign'
const WORKER_JWS = 'header.payload.signature'

let publicJwk: PublicJwk

beforeAll(async () => {
  const pair = await webcrypto.subtle.generateKey(
    {name: 'ECDSA', namedCurve: 'P-256'},
    true,
    ['sign', 'verify'],
  )
  /*
   * jose resolves to its Node build under jest and returns KeyObjects; the
   * library's runtime needs the browser's CryptoKeyPair.
   */
  Object.defineProperty(globalThis, 'CryptoKey', {
    value: pair.privateKey.constructor,
    configurable: true,
  })
  publicJwk = {
    ...(await webcrypto.subtle.exportKey('jwk', pair.publicKey)),
    kid: 'test-integration',
    alg: 'ES256',
    use: 'sig',
  } as PublicJwk
})

const protectedResource = {
  resource: ISSUER,
  authorization_servers: [ISSUER],
}

const authorizationServer = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/oauth/authorize`,
  token_endpoint: `${ISSUER}/oauth/token`,
  pushed_authorization_request_endpoint: `${ISSUER}/oauth/par`,
  revocation_endpoint: `${ISSUER}/oauth/revoke`,
  require_pushed_authorization_requests: true,
  response_types_supported: ['code'],
  response_modes_supported: ['query', 'fragment'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
  token_endpoint_auth_signing_alg_values_supported: ['ES256'],
  dpop_signing_alg_values_supported: ['ES256'],
  scopes_supported: ['atproto'],
  authorization_response_iss_parameter_supported: true,
  client_id_metadata_document_supported: true,
  subject_types_supported: ['public'],
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  })
}

function memoryStore<V extends {dpopKey: unknown}>() {
  const map = new Map<string, V>()
  return {
    get: (key: string) => Promise.resolve(map.get(key)),
    set: (key: string, value: V) => Promise.resolve(void map.set(key, value)),
    del: (key: string) => Promise.resolve(void map.delete(key)),
  }
}

const runtime: RuntimeImplementation = {
  async createKey(algs) {
    const pair = await webcrypto.subtle.generateKey(
      {name: 'ECDSA', namedCurve: 'P-256'},
      false,
      ['sign', 'verify'],
    )
    return WebcryptoKey.fromKeypair(pair as unknown as CryptoKeyPair, algs[0])
  },
  getRandomValues: length => webcrypto.getRandomValues(new Uint8Array(length)),
  async digest(data, {name}) {
    return new Uint8Array(
      await webcrypto.subtle.digest(`SHA-${name.slice(3)}`, data),
    )
  },
}

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

describe('confidential client over the remote key', () => {
  it('authenticates the pushed authorization request with the Worker assertion', async () => {
    const workerCalls: unknown[] = []
    let pushed: URLSearchParams | undefined
    const fakeFetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        const {pathname, origin} = new URL(request.url)
        if (origin === 'https://worker.example') {
          workerCalls.push(await request.json())
          return json({jws: WORKER_JWS})
        }
        switch (pathname) {
          case '/.well-known/oauth-protected-resource':
            return json(protectedResource)
          case '/.well-known/oauth-authorization-server':
            return json(authorizationServer)
          case '/oauth/par':
            pushed = new URLSearchParams(await request.text())
            return json(
              {
                request_uri: 'urn:ietf:params:oauth:request_uri:abc',
                expires_in: 60,
              },
              201,
            )
          default:
            return json({error: 'not_found'}, 404)
        }
      },
    )

    // the remote key calls the global fetch, the client the one it is given
    globalThis.fetch = fakeFetch
    const client = new OAuthClient({
      clientMetadata: buildConfidentialClientMetadata({keys: [publicJwk]}),
      keyset: [new RemoteAssertionKey(publicJwk, () => WORKER_URL)],
      responseMode: 'fragment',
      runtimeImplementation: runtime,
      stateStore: memoryStore() as unknown as StateStore,
      sessionStore: memoryStore() as unknown as SessionStore,
      handleResolver: ISSUER,
      fetch: fakeFetch,
    })

    const url = await client.authorize(ISSUER, {scope: OAUTH_SCOPE})

    expect(url.href).toContain('/oauth/authorize')
    expect(pushed?.get('client_id')).toBe(OAUTH_CLIENT_ID)
    expect(pushed?.get('client_assertion_type')).toBe(
      'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    )
    expect(pushed?.get('client_assertion')).toBe(WORKER_JWS)
    expect(workerCalls).toEqual([
      {iss: OAUTH_CLIENT_ID, sub: OAUTH_CLIENT_ID, aud: ISSUER},
    ])
  })
})
