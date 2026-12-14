import {HandleResolverError, OAuthResolverError} from '@atproto/oauth-client'

import {OAuthUnavailableError} from '../../errors'
import {findInCauseChain, getOAuthErrorCode} from '../../web/errors'

export type SignInErrorKind =
  'unavailable' | 'scope-refused' | 'not-found' | 'other'

function isResolutionError(error: unknown): boolean {
  return !!findInCauseChain(error, link =>
    link instanceof OAuthResolverError || link instanceof HandleResolverError
      ? true
      : undefined,
  )
}

/**
 * What went wrong when starting an OAuth sign-in, so the form can pick the
 * right text and next step.
 */
export function classifySignInError(error: unknown): SignInErrorKind {
  if (error instanceof OAuthUnavailableError) return 'unavailable'
  if (getOAuthErrorCode(error) === 'invalid_scope') return 'scope-refused'
  if (isResolutionError(error)) return 'not-found'
  return 'other'
}
