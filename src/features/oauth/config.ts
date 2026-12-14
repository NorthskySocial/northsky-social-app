import {buildAtprotoLoopbackClientMetadata} from '@atproto/oauth-client'

import config from './config.json'

/**
 * Single source for the OAuth client identity and the requested scope. The
 * client and the metadata builders read them from `config.json`. The served
 * metadata document, `bskyweb/static/oauth-client-metadata.json`, is
 * generated from the same data.
 */

export type PublicJwk = {
  kty: string
  crv?: string
  alg?: string
  kid?: string
  x?: string
  y?: string
  use?: string
  key_ops?: string[]
  d?: unknown
  [member: string]: unknown
}

export type PublicJwks = {keys: PublicJwk[]}

export type OAuthEnvironment = 'confidential' | 'loopback' | 'disabled'

export const OAUTH_SCOPE_ENTRIES: readonly string[] = config.scope
export const OAUTH_SCOPE = OAUTH_SCOPE_ENTRIES.join(' ')
export const OAUTH_OPTIONAL_SCOPES: readonly string[] = config.optionalScopes

export const OAUTH_CLIENT_NAME = config.clientName
export const OAUTH_ORIGIN = config.origin
export const OAUTH_CLIENT_ID = config.origin + config.metadataPath
export const OAUTH_REDIRECT_URI = config.origin + config.redirectPath
export const OAUTH_HANDLE_RESOLVER = config.handleResolver
export const OAUTH_DEFAULT_ON_WEB = config.defaultOnWeb

function assertPublicEs256Key(key: PublicJwk) {
  if (key.d !== undefined) {
    throw new Error(
      'OAuth client metadata must not contain private key material',
    )
  }
  if (!key.kid) {
    throw new Error('OAuth client key is missing a kid')
  }
  if (key.kty !== 'EC' || key.crv !== 'P-256' || key.alg !== 'ES256') {
    throw new Error('OAuth client key must be an EC P-256 ES256 key')
  }
}

export function buildConfidentialClientMetadata(jwks: PublicJwks) {
  if (jwks.keys.length === 0) {
    throw new Error('OAuth client metadata needs at least one key')
  }
  for (const key of jwks.keys) assertPublicEs256Key(key)
  return {
    client_id: OAUTH_CLIENT_ID,
    client_name: OAUTH_CLIENT_NAME,
    client_uri: OAUTH_ORIGIN,
    redirect_uris: [OAUTH_REDIRECT_URI] as [string],
    scope: OAUTH_SCOPE,
    token_endpoint_auth_method: 'private_key_jwt' as const,
    token_endpoint_auth_signing_alg: 'ES256' as const,
    response_types: ['code'] as ['code'],
    grant_types: ['authorization_code', 'refresh_token'] as [
      'authorization_code',
      'refresh_token',
    ],
    application_type: 'web' as const,
    dpop_bound_access_tokens: true as const,
    jwks,
  }
}

export function buildLoopbackClientMetadata({port}: {port?: string | number}) {
  const suffix = port ? `:${port}` : ''
  return buildAtprotoLoopbackClientMetadata({
    scope: OAUTH_SCOPE,
    redirect_uris: [`http://127.0.0.1${suffix}${config.redirectPath}`],
  })
}

export function resolveOAuthEnvironment(location: {
  protocol: string
  hostname: string
  port?: string
}): OAuthEnvironment {
  const {protocol, hostname, port} = location
  if (
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === 'localhost'
  ) {
    // The loopback redirect URI is plain http on 127.0.0.1, and the pending
    // authorization lives in this origin's IndexedDB, so an https loopback
    // origin could not get its callback back to its own state.
    return protocol === 'http:' ? 'loopback' : 'disabled'
  }
  const origin = `${protocol}//${hostname}${port ? `:${port}` : ''}`
  return origin === OAUTH_ORIGIN ? 'confidential' : 'disabled'
}
