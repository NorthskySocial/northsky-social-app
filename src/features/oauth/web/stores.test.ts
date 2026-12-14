/* oxlint-disable import/no-nodejs-modules */
import {webcrypto} from 'node:crypto'

import {WebcryptoKey} from '@atproto/jwk-webcrypto'

import {createKeyStore, encodeKey, type KeyValue} from './stores'

/*
 * The jest sandbox's `CryptoKey` is not the class Node's WebCrypto produces
 * keys with, and the library checks `instanceof CryptoKey`. Use Node's pair.
 */
Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  configurable: true,
})
beforeAll(async () => {
  const pair = await webcrypto.subtle.generateKey(
    {name: 'ECDSA', namedCurve: 'P-256'},
    false,
    ['sign'],
  )
  Object.defineProperty(globalThis, 'CryptoKey', {
    value: pair.privateKey.constructor,
    configurable: true,
  })
})

function memoryKv() {
  const map = new Map<string, unknown>()
  const kv: KeyValue = {
    get: key => Promise.resolve(map.get(key)),
    set: (key, value) => Promise.resolve(void map.set(key, value)),
    del: key => Promise.resolve(void map.delete(key)),
  }
  return {map, kv}
}

type Value = {dpopKey: WebcryptoKey; authMethod: string; tokenSet: object}

/*
 * jose resolves to its Node build under jest and returns KeyObjects, not the
 * CryptoKeyPair the browser build returns, so the key is made with WebCrypto
 * directly (non-extractable, as the browser build of `createKey` does).
 */
async function newValue(): Promise<Value> {
  const pair = await webcrypto.subtle.generateKey(
    {name: 'ECDSA', namedCurve: 'P-256'},
    false,
    ['sign', 'verify'],
  )
  const dpopKey = await WebcryptoKey.fromKeypair(
    pair as unknown as CryptoKeyPair,
    'test-kid',
  )
  return {dpopKey, authMethod: 'none', tokenSet: {access_token: 'tok'}}
}

describe('session store', () => {
  it('round-trips the key and the plain fields', async () => {
    const {kv} = memoryKv()
    const store = createKeyStore<Value>(kv, {name: 'session'})
    const value = await newValue()
    await store.set('did', value)
    const read = await store.get('did')
    expect(read?.dpopKey.kid).toBe(value.dpopKey.kid)
    expect(read?.authMethod).toBe('none')
    expect(read?.tokenSet).toEqual(value.tokenSet)
    await expect(
      read!.dpopKey.createJwt({alg: 'ES256'}, {iss: 'x'}),
    ).resolves.toEqual(expect.any(String))
  })

  it('keeps the private key non-extractable and out of the stored value', async () => {
    const {kv, map} = memoryKv()
    const store = createKeyStore<Value>(kv, {name: 'session'})
    const value = await newValue()
    await expect(
      crypto.subtle.exportKey('jwk', value.dpopKey.cryptoKeyPair.privateKey),
    ).rejects.toBeDefined()
    await store.set('did', value)
    const stored = map.get('did') as {dpopKey: {keyPair: CryptoKeyPair}}
    expect(stored.dpopKey.keyPair.privateKey).toBe(
      value.dpopKey.cryptoKeyPair.privateKey,
    )
    expect(stored.dpopKey.keyPair.privateKey.extractable).toBe(false)
    expect(JSON.stringify(stored)).not.toMatch(/"d":/)
  })

  it('returns old session records', async () => {
    const {kv} = memoryKv()
    const store = createKeyStore<Value>(kv, {name: 'session'})
    await store.set('did', await newValue())
    jest.useFakeTimers({now: Date.now() + 365 * 24 * 3600 * 1000})
    try {
      expect(await store.get('did')).toBeDefined()
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('state store', () => {
  it('expires and deletes records older than the ttl', async () => {
    const {kv, map} = memoryKv()
    const store = createKeyStore<Value>(kv, {ttlMs: 1000, name: 'state'})
    await store.set('s', await newValue())
    expect(await store.get('s')).toBeDefined()
    jest.useFakeTimers({now: Date.now() + 5000})
    try {
      expect(await store.get('s')).toBeUndefined()
      expect(map.has('s')).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('encodeKey', () => {
  it('rejects a key that is not a WebcryptoKey', () => {
    expect(() => encodeKey({kid: 'x'} as never)).toThrow()
  })
})
