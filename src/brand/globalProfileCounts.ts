import {type Client} from '@atproto/lex'
import {type AtIdentifierString} from '@atproto/syntax'

import {app} from '#/lexicons'
import {FALLBACK_APPVIEW} from './appview'
import {isCutoverLive, readAppviewCutover} from './appviewCutover'

type ProfileViewDetailed = app.bsky.actor.defs.ProfileViewDetailed

type ProfileCounts = Pick<
  ProfileViewDetailed,
  'followersCount' | 'followsCount' | 'postsCount'
>

export type ProfileWithCutoverCounts = ProfileViewDetailed & {
  cutoverCounts?: ProfileCounts
}

/**
 * During the `getProfile` trial, take only the counts from the cutover appview.
 * Once the method is live, the client already reads the whole profile there, and
 * `cutoverCounts` keeps Bluesky's counts from replacing them.
 */
export async function fetchProfileWithCutoverCounts(
  client: Client,
  actor: AtIdentifierString,
): Promise<ProfileWithCutoverCounts> {
  const method = app.bsky.actor.getProfile
  const params = {actor}
  if (isCutoverLive(method)) {
    const profile = await client.call(method, params)
    const {followersCount, followsCount, postsCount} = profile
    return {
      ...profile,
      cutoverCounts: {followersCount, followsCount, postsCount},
    }
  }

  const [profile, cutover] = await Promise.all([
    client.call(method, params),
    readAppviewCutover(client, method, {params}),
  ])

  if (!cutover || cutover.body.did !== profile.did) return profile

  const {followersCount, followsCount, postsCount} = cutover.body
  return {
    ...profile,
    followersCount: followersCount ?? profile.followersCount,
    followsCount: followsCount ?? profile.followsCount,
    postsCount: postsCount ?? profile.postsCount,
    cutoverCounts: {followersCount, followsCount, postsCount},
  }
}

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
 * Keep the routed profile and viewer state. Prefer cutover counts where
 * supplied and use Bluesky for the remaining global counts and known followers.
 */
export function mergeGlobalProfileCounts(
  routedProfile: ProfileWithCutoverCounts,
  blueskyProfile: ProfileViewDetailed,
): ProfileViewDetailed {
  return {
    ...routedProfile,
    followersCount:
      routedProfile.cutoverCounts?.followersCount ??
      blueskyProfile.followersCount ??
      routedProfile.followersCount,
    followsCount:
      routedProfile.cutoverCounts?.followsCount ??
      blueskyProfile.followsCount ??
      routedProfile.followsCount,
    postsCount:
      routedProfile.cutoverCounts?.postsCount ??
      blueskyProfile.postsCount ??
      routedProfile.postsCount,
    viewer: blueskyProfile.viewer?.knownFollowers
      ? {
          ...routedProfile.viewer,
          knownFollowers: blueskyProfile.viewer.knownFollowers,
        }
      : routedProfile.viewer,
  }
}
