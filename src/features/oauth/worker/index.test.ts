/* oxlint-disable import/no-nodejs-modules */
import {webcrypto} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

import {beforeAll, describe, expect, it} from '@jest/globals'

import worker, {type Env} from './index'

// The jest sandbox's WebCrypto is not Node's; the Worker runs on Node's.
Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  configurable: true,
})

const CLIENT_ID = 'https://client.example/oauth-client-metadata.json'
const ORIGIN = 'https://client.example'
const AUDIENCE = 'https://pds.example'

type Keys = {
  privateJwk: JsonWebKey & {kid: string}
  publicKey: webcrypto.CryptoKey
}
let keys: Keys

function b64urlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0))
}

function decodePart(part: string) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part))) as Record<
    string,
    unknown
  >
}

beforeAll(async () => {
  const pair = await webcrypto.subtle.generateKey(
    {name: 'ECDSA', namedCurve: 'P-256'},
    true,
    ['sign', 'verify'],
  )
  const privateJwk = {
    ...(await webcrypto.subtle.exportKey('jwk', pair.privateKey)),
    kid: 'test-kid',
  }
  keys = {privateJwk, publicKey: pair.publicKey}
})

function env(overrides: Partial<Env> = {}): Env {
  return {
    CLIENT_ID,
    ALLOWED_ORIGIN: ORIGIN,
    OAUTH_PRIVATE_JWK: JSON.stringify(keys.privateJwk),
    ...overrides,
  }
}

function post(
  body: unknown,
  headers: Record<string, string> = {origin: ORIGIN},
  url = 'https://worker.example/anything',
) {
  return new Request(url, {
    method: 'POST',
    headers: {'content-type': 'application/json', ...headers},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const valid = {iss: CLIENT_ID, sub: CLIENT_ID, aud: AUDIENCE}

async function sign(request: Request, e: Env = env()) {
  const response = await worker.fetch(request, e)
  const json = (await response.json()) as {jws?: string}
  return {response, jws: json.jws}
}

async function verify(jws: string): Promise<boolean> {
  const [header, payload, signature] = jws.split('.')
  return webcrypto.subtle.verify(
    {name: 'ECDSA', hash: 'SHA-256'},
    keys.publicKey,
    b64urlToBytes(signature),
    new TextEncoder().encode(`${header}.${payload}`),
  )
}

describe('signing', () => {
  it('signs exactly the header and claims it builds itself', async () => {
    const before = Math.floor(Date.now() / 1000)
    const {response, jws} = await sign(post(valid))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await verify(jws!)).toBe(true)
    const [header, payload] = jws!.split('.').slice(0, 2).map(decodePart)
    expect(header).toEqual({alg: 'ES256', kid: 'test-kid', typ: 'JWT'})
    expect(Object.keys(payload).sort()).toEqual(
      ['aud', 'exp', 'iat', 'iss', 'jti', 'sub'].sort(),
    )
    expect(payload.iss).toBe(CLIENT_ID)
    expect(payload.sub).toBe(CLIENT_ID)
    expect(payload.aud).toBe(AUDIENCE)
    expect((payload.exp as number) - (payload.iat as number)).toBe(150)
    expect(payload.iat as number).toBeLessThanOrEqual(before)
  })

  it('ignores anything else the caller sends and never repeats a jti', async () => {
    const hostile = {
      ...valid,
      iat: 1,
      exp: 2,
      jti: 'chosen',
      kid: 'other',
      alg: 'none',
      scope: 'x',
    }
    const first = await sign(post(hostile))
    const second = await sign(post(hostile))
    const a = decodePart(first.jws!.split('.')[1])
    const b = decodePart(second.jws!.split('.')[1])
    expect(a.jti).not.toBe('chosen')
    expect(a.jti).not.toBe(b.jti)
    expect(a.iat).not.toBe(1)
    expect(Object.keys(a)).not.toContain('scope')
    expect(decodePart(first.jws!.split('.')[0]).kid).toBe('test-kid')
  })

  it('serves any route or host', async () => {
    const {response} = await sign(
      post(valid, {origin: ORIGIN}, 'https://other.example/a/b?c=d'),
    )
    expect(response.status).toBe(200)
  })

  it('signs for whatever identity the deployment configures, and only that', async () => {
    const otherId = 'https://other.example/meta.json'
    const otherEnv = env({
      CLIENT_ID: otherId,
      ALLOWED_ORIGIN: 'https://other.example',
    })
    const ok = await sign(
      post(
        {iss: otherId, sub: otherId, aud: AUDIENCE},
        {origin: 'https://other.example'},
      ),
      otherEnv,
    )
    expect(ok.response.status).toBe(200)
    const refused = await sign(post(valid), otherEnv)
    expect(refused.response.status).toBe(403)
    const refusedBody = await sign(
      post(valid, {origin: 'https://other.example'}),
      otherEnv,
    )
    expect(refusedBody.response.status).toBe(400)
  })
})

describe('misconfiguration', () => {
  it.each([
    ['CLIENT_ID missing', {CLIENT_ID: undefined}],
    ['ALLOWED_ORIGIN missing', {ALLOWED_ORIGIN: undefined}],
    ['CLIENT_ID not https', {CLIENT_ID: 'http://client.example/m.json'}],
    ['ALLOWED_ORIGIN not https', {ALLOWED_ORIGIN: 'http://client.example'}],
    ['secret missing', {OAUTH_PRIVATE_JWK: undefined}],
  ])('answers 500 and signs nothing: %s', async (_name, overrides) => {
    for (const request of [
      post(valid),
      new Request('https://w.example/', {
        method: 'OPTIONS',
        headers: {origin: ORIGIN},
      }),
    ]) {
      const response = await worker.fetch(request, env(overrides))
      expect(response.status).toBe(500)
      expect(await response.text()).not.toContain('eyJ')
    }
  })

  it('answers 500 for a secret without kid, without echoing it', async () => {
    const {kid: _kid, ...noKid} = keys.privateJwk
    const secret = JSON.stringify(noKid)
    const response = await worker.fetch(
      post(valid),
      env({OAUTH_PRIVATE_JWK: secret}),
    )
    expect(response.status).toBe(500)
    const text = await response.text()
    expect(text).not.toContain(keys.privateJwk.d!)
    expect(text).not.toContain('eyJ')
  })

  it('answers 500 for an unparseable secret without echoing it', async () => {
    const response = await worker.fetch(
      post(valid),
      env({OAUTH_PRIVATE_JWK: '{not json'}),
    )
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('not json')
  })
})

describe('request validation', () => {
  it('answers preflight for the allowed origin', async () => {
    const response = await worker.fetch(
      new Request('https://w.example/', {
        method: 'OPTIONS',
        headers: {origin: ORIGIN},
      }),
      env(),
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(response.headers.get('vary')).toBe('origin')
  })

  it('refuses a wrong or missing Origin', async () => {
    expect(
      (await sign(post(valid, {origin: 'https://evil.example'}))).response
        .status,
    ).toBe(403)
    expect((await sign(post(valid, {}))).response.status).toBe(403)
  })

  it('refuses other methods', async () => {
    const response = await worker.fetch(
      new Request('https://w.example/', {
        method: 'GET',
        headers: {origin: ORIGIN},
      }),
      env(),
    )
    expect(response.status).toBe(405)
  })

  it('refuses an oversized body', async () => {
    const response = await worker.fetch(
      post({...valid, padding: 'x'.repeat(5000)}),
      env(),
    )
    expect(response.status).toBe(413)
  })

  it('bounds a streamed body that declares no length', async () => {
    let pulled = 0
    const chunk = new TextEncoder().encode('x'.repeat(1024))
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++
        if (pulled > 100) controller.close()
        else controller.enqueue(chunk)
      },
    })
    const request = new Request('https://w.example/', {
      method: 'POST',
      headers: {origin: ORIGIN},
      body,
      duplex: 'half',
    } as RequestInit)
    expect(request.headers.get('content-length')).toBeNull()
    const response = await worker.fetch(request, env())
    expect(response.status).toBe(413)
    // it stopped reading near the limit instead of draining the stream
    expect(pulled).toBeLessThan(10)
  })

  it('refuses invalid JSON and a foreign iss or sub', async () => {
    expect((await sign(post('not json'))).response.status).toBe(400)
    expect(
      (await sign(post({...valid, iss: 'https://other.example/m.json'})))
        .response.status,
    ).toBe(400)
    expect(
      (await sign(post({...valid, sub: 'https://other.example/m.json'})))
        .response.status,
    ).toBe(400)
  })

  it.each([
    'http://pds.example',
    'https://pds.example/path',
    'https://pds.example?x=y',
    'https://user:pass@pds.example',
    'https://pds.example#frag',
  ])('refuses audience %s', async aud => {
    expect((await sign(post({...valid, aud}))).response.status).toBe(400)
  })
})

describe('audience length', () => {
  it('refuses an audience over 512 characters', async () => {
    const aud = `https://${'a'.repeat(600)}.example`
    expect((await sign(post({...valid, aud}))).response.status).toBe(400)
  })
})

type Wrangler = {
  route?: unknown
  routes?: unknown
  vars: Record<string, string>
}

function readWrangler(dir: string): Wrangler {
  return JSON.parse(
    readFileSync(join(dir, 'wrangler.json'), 'utf8'),
  ) as Wrangler
}

describe('deployment-neutral source', () => {
  const dir = join(__dirname)

  it('names no client, origin or host and sets no routes', () => {
    const source = readFileSync(join(dir, 'index.ts'), 'utf8')
    expect(source).not.toMatch(/northsky/i)
    expect(source).not.toContain('https://')
    const wrangler = readWrangler(dir)
    expect(wrangler.route).toBeUndefined()
    expect(wrangler.routes).toBeUndefined()
    // only the two public identity values; the signing key is a secret
    expect(Object.keys(wrangler.vars).sort()).toEqual([
      'ALLOWED_ORIGIN',
      'CLIENT_ID',
    ])
  })

  it('commits the production identity of the client metadata', () => {
    const wrangler = readWrangler(dir)
    const config = require('../config') as typeof import('../config')
    expect(wrangler.vars.CLIENT_ID).toBe(config.OAUTH_CLIENT_ID)
    expect(wrangler.vars.ALLOWED_ORIGIN).toBe(config.OAUTH_ORIGIN)
  })
})
