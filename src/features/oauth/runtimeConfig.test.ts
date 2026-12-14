import {afterEach, describe, expect, it} from '@jest/globals'

import {getOAuthRuntimeConfig} from './runtimeConfig/index.web'

function setGlobal(value: unknown) {
  Object.defineProperty(globalThis, '__NORTHSKY_OAUTH__', {
    value,
    configurable: true,
    writable: true,
  })
}

afterEach(() => {
  delete (globalThis as {__NORTHSKY_OAUTH__?: unknown}).__NORTHSKY_OAUTH__
})

describe('getOAuthRuntimeConfig (web)', () => {
  it('returns the config for a valid global', () => {
    setGlobal({assertionUrl: 'https://oauth.example/sign'})
    expect(getOAuthRuntimeConfig()).toEqual({
      assertionUrl: 'https://oauth.example/sign',
    })
  })

  it.each([
    ['a missing global', undefined],
    ['a string', 'https://oauth.example/sign'],
    ['an http URL', {assertionUrl: 'http://x'}],
    ['a URL with credentials', {assertionUrl: 'https://u:p@x'}],
    ['an empty object', {}],
    ['a non-string URL', {assertionUrl: 42}],
    ['an unparseable URL', {assertionUrl: 'not a url'}],
  ])('returns undefined for %s', (_name, value) => {
    setGlobal(value)
    expect(getOAuthRuntimeConfig()).toBeUndefined()
  })

  it('sees a value set after the first call', () => {
    expect(getOAuthRuntimeConfig()).toBeUndefined()
    setGlobal({assertionUrl: 'https://late.example/'})
    expect(getOAuthRuntimeConfig()?.assertionUrl).toBe('https://late.example/')
  })
})
