import {WebcryptoKey} from '@atproto/jwk-webcrypto'
import {type RuntimeImplementation} from '@atproto/oauth-client'

/**
 * WebCrypto runtime for the base `OAuthClient`. `@atproto/oauth-client-browser`
 * ships the same pieces but does not export them and cannot take a keyset, so
 * the confidential client needs its own.
 */
export function createOAuthRuntime(): RuntimeImplementation {
  if (typeof crypto !== 'object' || !crypto?.subtle) {
    throw new Error('WebCrypto with SubtleCrypto is required')
  }
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  return {
    /*
     * Generated keys are non-extractable: the DPoP private key can be used but
     * never read back, which is what limits the damage of a stolen token.
     */
    createKey: algs => WebcryptoKey.generate(algs),
    getRandomValues: length => crypto.getRandomValues(new Uint8Array(length)),
    async digest(data, {name}) {
      const hash = await crypto.subtle.digest(`SHA-${name.slice(3)}`, data)
      return new Uint8Array(hash)
    },
    requestLock: locks?.request
      ? (name, fn) => locks.request(name, {mode: 'exclusive'}, async () => fn())
      : undefined,
  }
}
