import {type SessionAccount} from '#/state/session/types'
import {
  hasStoredSession,
  isEmailUnavailable,
  isOAuthAccount,
  pdsAccountPageUrl,
} from './account'

function account(overrides: Partial<SessionAccount>): SessionAccount {
  return {
    service: 'https://northsky.social/',
    did: 'did:plc:abc',
    handle: 'alice.northsky.social',
    ...overrides,
  }
}

describe('isEmailUnavailable', () => {
  it('is true only for an OAuth session without email', () => {
    expect(isEmailUnavailable(account({}))).toBe(false)
    expect(
      isEmailUnavailable(account({isOauthSession: true, email: 'a@b'})),
    ).toBe(false)
    expect(isEmailUnavailable(account({isOauthSession: true}))).toBe(true)
  })
})

describe('hasStoredSession', () => {
  it('counts OAuth markers and refresh tokens', () => {
    expect(hasStoredSession(account({isOauthSession: true}))).toBe(true)
    expect(hasStoredSession(account({refreshJwt: 'r'}))).toBe(true)
    expect(hasStoredSession(account({}))).toBe(false)
    expect(isOAuthAccount(account({isOauthSession: true}))).toBe(true)
  })
})

describe('pdsAccountPageUrl', () => {
  it('uses the issuer for an OAuth account and pdsUrl otherwise', () => {
    expect(
      pdsAccountPageUrl(
        account({
          isOauthSession: true,
          pdsUrl: 'https://pds.example/',
          service: 'https://issuer.example/',
        }),
      )?.href,
    ).toBe('https://issuer.example/account')
    expect(
      pdsAccountPageUrl(
        account({pdsUrl: 'https://pds.example/', service: 'https://other/'}),
      )?.href,
    ).toBe('https://pds.example/account')
    expect(pdsAccountPageUrl(account({}))?.href).toBe(
      'https://northsky.social/account',
    )
  })

  it('returns undefined for an unparseable URL', () => {
    expect(
      pdsAccountPageUrl(account({pdsUrl: 'not a url', service: 'nope'})),
    ).toBeUndefined()
  })
})
