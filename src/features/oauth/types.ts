import {type OAuthSession} from '@atproto/oauth-client'

import {type SessionBundle} from '#/state/session/session-core'

export type SessionDeletedHandler = (did: string, cause: unknown) => void

/**
 * A session bundle over an OAuth session. The three clients are built by the
 * same factories as for password sessions; only the auth core differs.
 */
export type OAuthSessionBundle = Omit<SessionBundle, 'session'> & {
  session: OAuthSession
}

/** Written into the page by `bskyweb`; see `runtimeConfig/index.web.ts`. */
export type OAuthRuntimeConfig = {assertionUrl: string}
