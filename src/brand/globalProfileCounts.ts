import {type Client} from '@atproto/lex'
import {type AtIdentifierString} from '@atproto/syntax'

import {app} from '#/lexicons'
import {FALLBACK_APPVIEW} from './appview'

type ProfileViewDetailed = app.bsky.actor.defs.ProfileViewDetailed

/**
 * Read a profile from the Bluesky appview, whichever appview the client is
 * routed to. Mirrors the per-call override in `src/brand/searchRouting.ts`.
 */
export function fetchBlueskyProfile(
  client: Client,
  did: string,
): Promise<ProfileViewDetailed> {
  return client.call(
    app.bsky.actor.getProfile,
    {actor: did as AtIdentifierString},
    {service: `${FALLBACK_APPVIEW.did}#bsky_appview`},
  )
}

/**
 * Keep the routed appview's profile and viewer state, but prefer Bluesky's
 * global counts and known followers.
 */
export function mergeGlobalProfileCounts(
  routedProfile: ProfileViewDetailed,
  blueskyProfile: ProfileViewDetailed,
): ProfileViewDetailed {
  return {
    ...routedProfile,
    followersCount:
      blueskyProfile.followersCount ?? routedProfile.followersCount,
    followsCount: blueskyProfile.followsCount ?? routedProfile.followsCount,
    postsCount: blueskyProfile.postsCount ?? routedProfile.postsCount,
    viewer: blueskyProfile.viewer?.knownFollowers
      ? {
          ...routedProfile.viewer,
          knownFollowers: blueskyProfile.viewer.knownFollowers,
        }
      : routedProfile.viewer,
  }
}
