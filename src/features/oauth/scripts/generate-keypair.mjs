/* oxlint-disable import/no-nodejs-modules */
/*
 * Generates the ES256 (P-256) key pair for the confidential OAuth client.
 *
 * - The PUBLIC key is written to `../public-jwks.json` as `{keys: [public]}`.
 *   It is not secret and is committed; the client metadata embeds it.
 * - The PRIVATE key is printed to stdout ONLY, as one JSON line, and written
 *   nowhere. Redirect it to a file outside the repository with owner-only
 *   permissions, or paste it straight into `wrangler secret put
 *   OAUTH_PRIVATE_JWK`. It must never be committed, logged or pasted into a
 *   shared transcript.
 *
 * Both halves share the `kid`. Writing a new public key replaces the old one,
 * which is a key rotation: sessions that authenticated with the old `kid` can
 * no longer refresh and their users have to sign in again. The script
 * therefore refuses to overwrite an existing file without --force.
 *
 * Usage:
 *   umask 077; node generate-keypair.mjs [--kid <kid>] [--force] > ~/private-jwk.json
 *
 * The default `kid` is `test-<date>-<random>`. For a key held in the
 * organisation's vault, pass a deliberate non-test `kid`, for example
 * `--kid northsky-2027-01`, then rerun generate-client-metadata.mjs.
 */
import {randomBytes, generateKeyPairSync} from 'node:crypto'
import {existsSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const outFile = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'public-jwks.json',
)

const args = process.argv.slice(2)
const force = args.includes('--force')
const kidAt = args.indexOf('--kid')
const date = new Date().toISOString().slice(0, 10).replaceAll('-', '')
const kid =
  kidAt === -1
    ? `test-${date}-${randomBytes(4).toString('hex')}`
    : args[kidAt + 1]

if (!kid || kid.startsWith('--')) {
  console.error('generate-keypair: --kid needs a value')
  process.exit(1)
}
if (existsSync(outFile) && !force) {
  console.error(
    `generate-keypair: ${outFile} already exists.\n` +
      'Overwriting it rotates the key and signs out every confidential\n' +
      'session. Pass --force only if that is intended.',
  )
  process.exit(1)
}

const {publicKey, privateKey} = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
})
const publicJwk = publicKey.export({format: 'jwk'})
const privateJwk = privateKey.export({format: 'jwk'})
for (const jwk of [publicJwk, privateJwk]) {
  jwk.kid = kid
  jwk.alg = 'ES256'
  jwk.use = 'sig'
}

// The private key goes out first: if the reader is gone, the existing public
// JWKS stays in place and the rotation can be rerun.
await new Promise((resolve, reject) => {
  process.stdout.write(`${JSON.stringify(privateJwk)}\n`, error =>
    error ? reject(error) : resolve(undefined),
  )
})
writeFileSync(outFile, `${JSON.stringify({keys: [publicJwk]}, null, 2)}\n`)
