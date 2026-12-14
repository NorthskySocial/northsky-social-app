/** OAuth sign-in cannot run here (wrong origin, no WebCrypto, no config). */
export class OAuthUnavailableError extends Error {
  constructor(message = 'OAuth sign-in is not available') {
    super(message)
    this.name = 'OAuthUnavailableError'
  }
}

/**
 * The server granted less than the app needs (or a `transition:*` scope).
 * `missing` holds the redacted scope entries that were not granted.
 */
export class OAuthScopeRefusedError extends Error {
  readonly missing: readonly string[]

  constructor(missing: readonly string[]) {
    super('The server did not grant the permissions the app needs')
    this.name = 'OAuthScopeRefusedError'
    this.missing = missing
  }
}

/**
 * The stored OAuth session cannot be used any more (revoked, refresh refused,
 * not found). The message is already sanitized.
 */
export class OAuthSessionGoneError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OAuthSessionGoneError'
  }
}
