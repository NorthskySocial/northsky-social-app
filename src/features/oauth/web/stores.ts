import {type Key} from '@atproto/jwk'
import {WebcryptoKey} from '@atproto/jwk-webcrypto'
import {type SessionStore, type StateStore} from '@atproto/oauth-client'
import {createStore, del, entries, get, set} from 'idb-keyval'

import {logger} from '#/logger'
import {describeOAuthError} from './errors'

/**
 * IndexedDB-backed stores for the OAuth client. The DPoP key is a
 * non-extractable `CryptoKeyPair`; it is structured-cloned into IndexedDB and
 * rehydrated with `WebcryptoKey.fromKeypair`. It is never turned into JSON or
 * written to localStorage, which is what keeps the key unreadable by script.
 */

export type KeyValue = {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => Promise<void>
  del: (key: string) => Promise<void>
}

type EncodedKey = {keyId: string; keyPair: CryptoKeyPair}

type StoredRecord = {
  dpopKey: EncodedKey
  storedAt?: number
  [field: string]: unknown
}

const STATE_TTL_MS = 15 * 60 * 1000

export function encodeKey(key: Key): EncodedKey {
  if (!(key instanceof WebcryptoKey) || !key.kid) {
    throw new Error('oauth: the DPoP key must be a WebcryptoKey with a kid')
  }
  return {keyId: key.kid, keyPair: key.cryptoKeyPair}
}

function decodeKey(encoded: EncodedKey): Promise<WebcryptoKey> {
  return WebcryptoKey.fromKeypair(encoded.keyPair, encoded.keyId)
}

/**
 * A `SimpleStore` over `kv` for values that carry a `dpopKey`. With `ttlMs`,
 * records expire on read (pending authorization states are short-lived;
 * sessions are not).
 */
export function createKeyStore<V extends {dpopKey: Key}>(
  kv: KeyValue,
  options: {ttlMs?: number; name: string},
) {
  const {ttlMs, name} = options
  return {
    async get(key: string): Promise<V | undefined> {
      try {
        const stored = (await kv.get(key)) as StoredRecord | undefined
        if (!stored) return undefined
        const {dpopKey, storedAt, ...rest} = stored
        if (
          ttlMs !== undefined &&
          (typeof storedAt !== 'number' || Date.now() - storedAt > ttlMs)
        ) {
          await kv.del(key)
          return undefined
        }
        return {...rest, dpopKey: await decodeKey(dpopKey)} as unknown as V
      } catch (err) {
        logger.error('oauth: store read failed', {
          store: name,
          ...describeOAuthError(err),
        })
        throw err
      }
    },
    async set(key: string, value: V): Promise<void> {
      try {
        const {dpopKey, ...rest} = value
        const record: StoredRecord = {
          ...rest,
          dpopKey: encodeKey(dpopKey),
          ...(ttlMs !== undefined ? {storedAt: Date.now()} : {}),
        }
        await kv.set(key, record)
      } catch (err) {
        logger.error('oauth: store write failed', {
          store: name,
          ...describeOAuthError(err),
        })
        throw err
      }
    },
    del: (key: string) => kv.del(key),
  }
}

type IdbKeyValue = KeyValue & {
  entries: () => Promise<[IDBValidKey, unknown][]>
}

function idbKeyValue(dbName: string): IdbKeyValue {
  /*
   * One database per store: idb-keyval creates a single object store per
   * database, so two stores in one database would not exist after first open.
   */
  const store = createStore(dbName, 'kv')
  return {
    get: key => get(key, store),
    set: (key, value) => set(key, value, store),
    del: key => del(key, store),
    entries: () => entries(store),
  }
}

/** Abandoned sign-ins leave a PKCE verifier and a key behind; sweep them. */
async function pruneExpired(kv: IdbKeyValue, ttlMs: number): Promise<void> {
  try {
    const cutoff = Date.now() - ttlMs
    for (const [key, value] of await kv.entries()) {
      const storedAt = (value as StoredRecord | undefined)?.storedAt
      if (typeof storedAt !== 'number' || storedAt < cutoff) {
        await kv.del(key as string)
      }
    }
  } catch {
    // best effort only
  }
}

export function createOAuthStateStore(): StateStore {
  const kv = idbKeyValue('northsky-oauth-state')
  void pruneExpired(kv, STATE_TTL_MS)
  return createKeyStore<Parameters<StateStore['set']>[1]>(kv, {
    ttlMs: STATE_TTL_MS,
    name: 'state',
  })
}

export function createOAuthSessionStore(): SessionStore {
  return createKeyStore<Parameters<SessionStore['set']>[1]>(
    idbKeyValue('northsky-oauth-session'),
    {name: 'session'},
  )
}
