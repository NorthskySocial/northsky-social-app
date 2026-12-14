import {useMemo} from 'react'
import {useQuery} from '@tanstack/react-query'

import {STALE} from '#/state/queries'
import {createQueryKey} from '#/state/queries/util'
import {useAppview, useAppviewClient} from '#/state/session'
import {type app} from '#/lexicons'
import {FALLBACK_APPVIEW} from './appview'
import {
  fetchBlueskyProfile,
  mergeGlobalProfileCounts,
} from './globalProfileCounts'

type ProfileViewDetailed = app.bsky.actor.defs.ProfileViewDetailed

/**
 * Overlay Bluesky's global counts on a profile read from another appview.
 *
 * The counts are a separate query with a long stale time, so only screens
 * that show them pay for the second appview request, and a refetch of the
 * profile does not repeat it. When the account already reads from Bluesky,
 * or the request fails, the profile is returned unchanged.
 *
 * Call it on the value you display, after `useProfileShadow`: the shadow
 * cache is keyed by the cached profile object, and a merged copy is not in it.
 */
export function useProfileWithGlobalCounts<
  T extends ProfileViewDetailed | undefined,
>(profile: T): T {
  const appview = useAppview()
  const client = useAppviewClient()
  const did = profile?.did

  const {data: blueskyProfile} = useQuery({
    enabled: !!did && appview.did !== FALLBACK_APPVIEW.did,
    staleTime: STALE.MINUTES.FIVE,
    queryKey: createQueryKey('global-profile-counts', {did}),
    queryFn: () => fetchBlueskyProfile(client, did!),
  })

  // The profile screen puts this value in effect dependency arrays.
  return useMemo(
    () =>
      profile && blueskyProfile
        ? (mergeGlobalProfileCounts(profile, blueskyProfile) as T)
        : profile,
    [profile, blueskyProfile],
  )
}
