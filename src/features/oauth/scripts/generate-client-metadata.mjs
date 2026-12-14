/* oxlint-disable import/no-nodejs-modules */
/*
 * Writes the OAuth client metadata document that `bskyweb` serves at
 * `/oauth-client-metadata.json`, from `config.json` (identity and scope) and
 * `public-jwks.json` (the public key). Run it after changing either, then
 * commit the result; `metadataFile.test.ts` fails when the file is stale.
 *
 * The document must equal `buildConfidentialClientMetadata` in `config.ts`.
 * That test is what keeps this restatement honest.
 *
 * Usage: node generate-client-metadata.mjs
 */
import {readFileSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
/**
 * @param {string} path
 * @returns {unknown}
 */
const read = path => JSON.parse(readFileSync(join(here, path), 'utf8'))
/**
 * @typedef {{
 *   clientName: string
 *   origin: string
 *   metadataPath: string
 *   redirectPath: string
 *   scope: string[]
 * }} Config
 * @typedef {{keys: Record<string, unknown>[]}} Jwks
 */
const config = /** @type {Config} */ (read('../config.json'))
const jwks = /** @type {Jwks} */ (read('../public-jwks.json'))
const outFile = join(
  here,
  '..',
  '..',
  '..',
  '..',
  'bskyweb',
  'static',
  'oauth-client-metadata.json',
)

for (const key of jwks.keys) {
  if (key.d !== undefined) {
    console.error(
      'generate-client-metadata: public-jwks.json holds a private key',
    )
    process.exit(1)
  }
  if (
    !key.kid ||
    key.kty !== 'EC' ||
    key.crv !== 'P-256' ||
    key.alg !== 'ES256'
  ) {
    console.error(
      'generate-client-metadata: keys must be EC P-256 ES256 with a kid',
    )
    process.exit(1)
  }
}

const metadata = {
  client_id: config.origin + config.metadataPath,
  client_name: config.clientName,
  client_uri: config.origin,
  redirect_uris: [config.origin + config.redirectPath],
  scope: config.scope.join(' '),
  token_endpoint_auth_method: 'private_key_jwt',
  token_endpoint_auth_signing_alg: 'ES256',
  response_types: ['code'],
  grant_types: ['authorization_code', 'refresh_token'],
  application_type: 'web',
  dpop_bound_access_tokens: true,
  jwks,
}

writeFileSync(outFile, `${JSON.stringify(metadata, null, 2)}\n`)
