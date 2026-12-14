/**
 * Cloudflare Worker that signs OAuth client assertions for the confidential
 * web client (`private_key_jwt`, ES256).
 *
 * It is stateless and holds the private key as a secret. It builds the JWT
 * header and claims itself and takes the time from its own clock; the caller
 * only names the audience. It signs only when `iss` and `sub` are the
 * configured client id.
 *
 * Identity comes from the deployment, not from this file: `CLIENT_ID` and
 * `ALLOWED_ORIGIN` are Wrangler vars, `OAUTH_PRIVATE_JWK` is a secret. There is
 * no fallback value for any of them; a Worker missing one answers 500 and
 * signs nothing. No imports, so Wrangler bundles this file as is.
 */

export interface Env {
  /** Secret. The private ES256 JWK, as JSON, with a `kid`. */
  OAUTH_PRIVATE_JWK?: string
  /** Var. The client id (URL of the client metadata document). */
  CLIENT_ID?: string
  /** Var. The only origin allowed to call this Worker. */
  ALLOWED_ORIGIN?: string
}

const MAX_BODY_BYTES = 4096
const MAX_AUDIENCE_LENGTH = 512
// A little in the past tolerates clock skew at the authorization server.
const BACKDATE_SECONDS = 30
const LIFETIME_SECONDS = 120

type Config = {clientId: string; allowedOrigin: string; privateJwk: string}

function parseHttps(value: string | undefined): URL | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.host ? url : undefined
  } catch {
    return undefined
  }
}

function readConfig(env: Env): Config | undefined {
  const clientId = parseHttps(env.CLIENT_ID)
  const origin = parseHttps(env.ALLOWED_ORIGIN)
  if (
    !clientId ||
    !origin ||
    origin.origin !== env.ALLOWED_ORIGIN ||
    !env.OAUTH_PRIVATE_JWK
  ) {
    return undefined
  }
  return {
    clientId: env.CLIENT_ID as string,
    allowedOrigin: env.ALLOWED_ORIGIN,
    privateJwk: env.OAUTH_PRIVATE_JWK,
  }
}

function corsHeaders(allowedOrigin: string): Record<string, string> {
  return {
    'access-control-allow-origin': allowedOrigin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
  }
}

function reply(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

/** An https origin with nothing else in it: no userinfo, path, query, hash. */
function isCleanHttpsOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_AUDIENCE_LENGTH) {
    return false
  }
  const url = parseHttps(value)
  return !!url && url.origin === value
}

function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function encodeJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)))
}

type PrivateKey = {key: CryptoKey; kid: string}

async function importPrivateKey(raw: string): Promise<PrivateKey | undefined> {
  try {
    const jwk = JSON.parse(raw) as Record<string, unknown>
    const {kty, crv, x, y, d, kid} = jwk
    if (
      kty !== 'EC' ||
      crv !== 'P-256' ||
      typeof x !== 'string' ||
      typeof y !== 'string' ||
      typeof d !== 'string' ||
      typeof kid !== 'string' ||
      !kid
    ) {
      return undefined
    }
    const key = await crypto.subtle.importKey(
      'jwk',
      {kty, crv, x, y, d},
      {name: 'ECDSA', namedCurve: 'P-256'},
      false,
      ['sign'],
    )
    return {key, kid}
  } catch {
    return undefined
  }
}

type Body = {tooLarge: true} | {tooLarge: false; value: unknown}

/**
 * Reads the body up to the limit. The limit is enforced while streaming, so a
 * chunked request without `Content-Length` cannot make the Worker buffer more
 * than it allows.
 */
async function readBody(request: Request): Promise<Body> {
  const declared = Number(request.headers.get('content-length'))
  if (declared > MAX_BODY_BYTES) return {tooLarge: true}
  const chunks: Uint8Array[] = []
  let total = 0
  if (request.body) {
    const reader = request.body.getReader()
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BODY_BYTES) {
        await reader.cancel()
        return {tooLarge: true}
      }
      chunks.push(value)
    }
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return {
      tooLarge: false,
      value: JSON.parse(new TextDecoder().decode(bytes)) as unknown,
    }
  } catch {
    return {tooLarge: false, value: undefined}
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const config = readConfig(env)
    if (!config) return reply(500, {error: 'misconfigured'})
    const cors = corsHeaders(config.allowedOrigin)

    if (request.method === 'OPTIONS') {
      return new Response(null, {status: 204, headers: cors})
    }
    if (request.headers.get('origin') !== config.allowedOrigin) {
      return reply(403, {error: 'forbidden'})
    }
    if (request.method !== 'POST') {
      return reply(405, {error: 'method not allowed'}, cors)
    }

    const read = await readBody(request)
    if (read.tooLarge) return reply(413, {error: 'too large'}, cors)
    const body = read.value
    if (typeof body !== 'object' || body === null) {
      return reply(400, {error: 'invalid request'}, cors)
    }
    const {iss, sub, aud} = body as Record<string, unknown>
    if (
      iss !== config.clientId ||
      sub !== config.clientId ||
      !isCleanHttpsOrigin(aud)
    ) {
      return reply(400, {error: 'invalid request'}, cors)
    }

    const privateKey = await importPrivateKey(config.privateJwk)
    if (!privateKey) return reply(500, {error: 'misconfigured'}, cors)

    const now = Math.floor(Date.now() / 1000)
    const signingInput = `${encodeJson({
      alg: 'ES256',
      kid: privateKey.kid,
      typ: 'JWT',
    })}.${encodeJson({
      iss: config.clientId,
      sub: config.clientId,
      aud,
      jti: crypto.randomUUID(),
      iat: now - BACKDATE_SECONDS,
      exp: now + LIFETIME_SECONDS,
    })}`
    const signature = await crypto.subtle.sign(
      {name: 'ECDSA', hash: 'SHA-256'},
      privateKey.key,
      new TextEncoder().encode(signingInput),
    )
    return reply(
      200,
      {jws: `${signingInput}.${base64Url(new Uint8Array(signature))}`},
      cors,
    )
  },
}
