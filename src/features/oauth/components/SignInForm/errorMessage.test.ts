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
    expect(
      classifySignInError(new OAuthResolverError('could not resolve')),
    ).toBe('not-found')
    expect(
      classifySignInError(
        new Error('wrapped', {cause: new HandleResolverError('x')}),
      ),
    ).toBe('not-found')
    expect(classifySignInError(new Error('boom'))).toBe('other')
  })
})
