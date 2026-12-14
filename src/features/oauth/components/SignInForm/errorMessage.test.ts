import {HandleResolverError, OAuthResolverError} from '@atproto/oauth-client'

import {OAuthUnavailableError} from '../../errors'
import {classifySignInError} from './errorMessage'

describe('classifySignInError', () => {
  it('maps the four cases', () => {
    expect(classifySignInError(new OAuthUnavailableError())).toBe('unavailable')
    expect(
      classifySignInError(
        Object.assign(new Error('x'), {error: 'invalid_scope', status: 400}),
      ),
    ).toBe('scope-refused')
    expect(classifySignInError(new Error('boom'))).toBe('other')
  })

  it('reports an account as absent only when the resolver says so', () => {
    const absent = Object.assign(
      new Error('Handle "x.test" does not resolve to a DID'),
      {name: 'IdentityResolverError'},
    )
    expect(
      classifySignInError(
        new OAuthResolverError('Failed to resolve identity: x.test', {
          cause: absent,
        }),
      ),
    ).toBe('not-found')
  })

  it('does not call a failed lookup an absent account', () => {
    expect(
      classifySignInError(
        new Error('wrapped', {
          cause: new HandleResolverError(
            'Invalid status code from resolveHandle method',
          ),
        }),
      ),
    ).toBe('lookup-failed')
    expect(
      classifySignInError(new OAuthResolverError('could not resolve')),
    ).toBe('lookup-failed')
  })
})
