/* oxlint-disable import/no-nodejs-modules */
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

import {describe, expect, it} from '@jest/globals'

import {buildConfidentialClientMetadata, type PublicJwks} from './config'
import publicJwks from './public-jwks.json'

const file = join(process.cwd(), 'bskyweb/static/oauth-client-metadata.json')

describe('served client metadata', () => {
  const served = JSON.parse(readFileSync(file, 'utf8')) as {
    jwks: PublicJwks
  }

  it('is what the client builds from config.json and public-jwks.json', () => {
    // Stale? Run: node src/features/oauth/scripts/generate-client-metadata.mjs
    expect(served).toEqual(buildConfidentialClientMetadata(publicJwks))
  })

  it('holds public keys only', () => {
    expect(served.jwks.keys.length).toBeGreaterThan(0)
    for (const key of served.jwks.keys) expect(key).not.toHaveProperty('d')
  })
})

describe('public-jwks.json', () => {
  it('has one EC P-256 ES256 key with a kid and no private member', () => {
    const {keys} = publicJwks as PublicJwks
    expect(keys).toHaveLength(1)
    expect(keys[0]).toMatchObject({kty: 'EC', crv: 'P-256', alg: 'ES256'})
    expect(keys[0].kid).toBeTruthy()
    expect(keys[0]).not.toHaveProperty('d')
  })
})
