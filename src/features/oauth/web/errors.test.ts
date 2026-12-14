import {describeOAuthError, getOAuthErrorCode, redactDids} from './errors'

const jwt = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLWJ5dGVz-_abcDEF'

describe('redactDids', () => {
  it('removes raw and encoded DIDs', () => {
    const out = redactDids(
      'a did:plc:abc123 b did%3Aplc%3Aabc123 c did:web:example.com#frag',
    )
    expect(out).not.toMatch(/abc123/)
    expect(out).not.toMatch(/example\.com/)
    expect(out).toContain('#frag')
  })
})

describe('describeOAuthError', () => {
  it('strips DIDs, JWTs and URL queries from the message', () => {
    const error = new Error(
      `bad did:plc:abc123 and did%3Aplc%3Aabc123 and ${jwt} at https://pds.example/cb?code=SECRETCODE&state=s#frag`,
    )
    const out = JSON.stringify(describeOAuthError(error))
    expect(out).not.toMatch(/abc123/)
    expect(out).not.toContain('eyJ')
    expect(out).not.toContain('SECRETCODE')
    expect(out).toContain('https://pds.example/cb')
  })

  it('reads code and status from the cause chain', () => {
    const inner = Object.assign(new Error('x'), {
      error: 'invalid_scope',
      status: 400,
    })
    const outer = new Error('outer', {cause: inner})
    expect(describeOAuthError(outer)).toMatchObject({
      kind: 'Error',
      oauthError: 'invalid_scope',
      status: 400,
    })
    expect(getOAuthErrorCode(outer)).toBe('invalid_scope')
  })

  it('does not echo non-error objects', () => {
    expect(describeOAuthError({secret: 'x'})).toEqual({kind: 'object'})
  })
})
