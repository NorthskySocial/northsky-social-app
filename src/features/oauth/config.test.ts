import {
  buildConfidentialClientMetadata,
  buildLoopbackClientMetadata,
  OAUTH_CLIENT_ID,
  OAUTH_SCOPE,
  OAUTH_SCOPE_ENTRIES,
  resolveOAuthEnvironment,
} from './config'

const publicKey = {
  kty: 'EC',
  crv: 'P-256',
  alg: 'ES256',
  kid: 'test-key',
  x: 'x',
  y: 'y',
}

describe('scope', () => {
  it('is the entries joined by single spaces', () => {
    expect(OAUTH_SCOPE.split(' ')).toEqual([...OAUTH_SCOPE_ENTRIES])
    expect(OAUTH_SCOPE_ENTRIES).toHaveLength(24)
    expect(OAUTH_SCOPE.startsWith('atproto ')).toBe(true)
  })

  it('has no duplicates and no transition scopes', () => {
    expect(new Set(OAUTH_SCOPE_ENTRIES).size).toBe(OAUTH_SCOPE_ENTRIES.length)
    expect(OAUTH_SCOPE_ENTRIES.some(e => e.startsWith('transition:'))).toBe(
      false,
    )
  })
})

describe('confidential metadata', () => {
  const metadata = buildConfidentialClientMetadata({keys: [publicKey]})

  it('uses the production client id with a same-origin redirect', () => {
    expect(metadata.client_id).toBe(
      'https://northsky.app/oauth-client-metadata.json',
    )
    expect(OAUTH_CLIENT_ID).toBe(metadata.client_id)
    expect(new URL(metadata.redirect_uris[0]).origin).toBe(
      new URL(metadata.client_id).origin,
    )
    expect(metadata.scope).toBe(OAUTH_SCOPE)
    expect(metadata.token_endpoint_auth_method).toBe('private_key_jwt')
  })

  it('rejects private key material', () => {
    expect(() =>
      buildConfidentialClientMetadata({keys: [{...publicKey, d: 'secret'}]}),
    ).toThrow()
  })

  it('rejects keys without kid or of the wrong type', () => {
    expect(() =>
      buildConfidentialClientMetadata({keys: [{...publicKey, kid: undefined}]}),
    ).toThrow()
    expect(() =>
      buildConfidentialClientMetadata({keys: [{...publicKey, crv: 'P-384'}]}),
    ).toThrow()
  })
})

describe('loopback metadata', () => {
  it('is a public client with the shared scope and the given port', () => {
    const metadata = buildLoopbackClientMetadata({port: '8081'})
    expect(metadata.scope).toBe(OAUTH_SCOPE)
    expect(metadata.token_endpoint_auth_method).toBe('none')
    expect(metadata.redirect_uris[0]).toBe('http://127.0.0.1:8081/')
    expect(metadata.client_id.startsWith('http://localhost?')).toBe(true)
  })
})

describe('resolveOAuthEnvironment', () => {
  it('maps origins to environments', () => {
    expect(
      resolveOAuthEnvironment({protocol: 'https:', hostname: 'northsky.app'}),
    ).toBe('confidential')
    for (const hostname of ['127.0.0.1', '[::1]', 'localhost']) {
      expect(
        resolveOAuthEnvironment({protocol: 'http:', hostname, port: '8081'}),
      ).toBe('loopback')
    }
    expect(
      resolveOAuthEnvironment({
        protocol: 'https:',
        hostname: '127.0.0.1',
        port: '8081',
      }),
    ).toBe('disabled')
    expect(
      resolveOAuthEnvironment({
        protocol: 'https:',
        hostname: 'staging.northsky.app',
      }),
    ).toBe('disabled')
    expect(
      resolveOAuthEnvironment({protocol: 'http:', hostname: 'northsky.app'}),
    ).toBe('disabled')
  })
})
