import {HandleResolverError, OAuthResolverError} from '@atproto/oauth-client'

import {OAuthUnavailableError} from '../../errors'
import {findInCauseChain, getOAuthErrorCode} from '../../web/errors'

export type SignInErrorKind =
  'unavailable' | 'scope-refused' | 'not-found' | 'lookup-failed' | 'other'

function isResolutionError(error: unknown): boolean {
  return !!findInCauseChain(error, link =>
    link instanceof OAuthResolverError || link instanceof HandleResolverError
      ? true
      : undefined,
  )
}

/*
 * The identity resolver's own verdicts that the handle names no usable
 * account. Anything else from a resolver (an unreachable or erroring service,
 * a malformed reply) says nothing about the account.
 */
const ABSENT_ACCOUNT_MESSAGE =
  /does not resolve to a DID|Invalid handle|does not include the handle/

function isAbsentAccount(error: unknown): boolean {
  return !!findInCauseChain(error, link =>
    link instanceof Error &&
    link.name === 'IdentityResolverError' &&
    ABSENT_ACCOUNT_MESSAGE.test(link.message)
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
  if (isAbsentAccount(error)) return 'not-found'
  if (isResolutionError(error)) return 'lookup-failed'
  return 'other'
}
