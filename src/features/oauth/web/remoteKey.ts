import {
  type Jwk,
  type JwtHeader,
  type JwtPayload,
  type SignedJwt,
} from '@atproto/jwk'
import {JoseKey} from '@atproto/jwk-jose'

import {type PublicJwk} from '../config'

const MAX_DETAIL_LENGTH = 200
/** Covers the whole exchange: connect, headers and body. */
const ASSERTION_TIMEOUT_MS = 10_000

/**
 * The confidential client's signing key. It holds only the PUBLIC JWK; the
 * private key stays in the assertion Worker, and `createJwt` asks the Worker
 * for the signed client assertion.
 *
 * `createClientCredentialsFactory` in `@atproto/oauth-client` builds the claims
 * (`iss`, `sub`, `aud`, `jti`, `iat`, `exp`) and calls `key.createJwt`; the
 * Worker ignores all but `iss`, `sub` and `aud` and builds its own claims.
 *
 * Failures are plain `Error`s on purpose. A Worker outage or missing runtime
 * config must never look like a dead session: the library deletes a session
 * for `TokenRefreshError` and friends, and `createJwt` runs when a token is
 * refreshed, so anything fatal thrown here would sign users out. (The library
 * wraps only the key lookup in `AuthMethodUnsatisfiableError`, not this call.)
 */
export class RemoteAssertionKey extends JoseKey {
  private readonly getAssertionUrl: () => string | undefined

  /**
   * `use` and `key_ops` are dropped: the key schema rejects a signing usage on
   * a public JWK, and a key without either matches every usage. The keyset
   * then decides on `isPrivate` alone (see below).
   */
  constructor(publicJwk: PublicJwk, getAssertionUrl: () => string | undefined) {
    const {use: _use, key_ops: _keyOps, ...rest} = publicJwk
    super(rest as unknown as Jwk)
    this.getAssertionUrl = getAssertionUrl
  }

  /*
   * The keyset only offers a key for signing if it is private. No private
   * material is held; the signature is made remotely.
   */
  override get isPrivate(): boolean {
    return true
  }

  override async createJwt(
    _header: JwtHeader,
    payload: JwtPayload,
  ): Promise<SignedJwt> {
    // Resolved on each call: the URL is runtime configuration.
    const url = this.getAssertionUrl()
    if (!url) throw new Error('oauth: assertion URL is not configured')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ASSERTION_TIMEOUT_MS)
    try {
      let response: Response
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({
            iss: payload.iss,
            sub: payload.sub,
            aud: payload.aud,
          }),
          signal: controller.signal,
        })
      } catch {
        throw new Error(
          controller.signal.aborted
            ? 'oauth: assertion Worker timed out'
            : 'oauth: assertion Worker unreachable',
        )
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(
          `oauth: assertion Worker answered ${response.status}${
            detail ? `: ${detail.slice(0, MAX_DETAIL_LENGTH)}` : ''
          }`,
        )
      }
      const body = (await response.json().catch(() => undefined)) as
        {jws?: unknown} | undefined
      if (controller.signal.aborted) {
        throw new Error('oauth: assertion Worker timed out')
      }
      if (typeof body?.jws !== 'string' || !body.jws) {
        throw new Error('oauth: assertion Worker returned no jws')
      }
      return body.jws as SignedJwt
    } finally {
      clearTimeout(timer)
    }
  }
}
