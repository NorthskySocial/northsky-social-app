import {type Client} from '@atproto/lex'

import {app} from '#/lexicons'
import {
  fetchBlueskyProfile,
  mergeGlobalProfileCounts,
} from '../globalProfileCounts'

const BLACKSKY_PROFILE: app.bsky.actor.defs.ProfileViewDetailed = {
  did: 'did:plc:profile',
  handle: 'profile.test',
  displayName: 'Blacksky name',
  followersCount: 5_716,
  followsCount: 4_167,
  postsCount: 47_404,
  viewer: {
    muted: true,
  },
}

const BLUESKY_PROFILE: app.bsky.actor.defs.ProfileViewDetailed = {
  did: 'did:plc:profile',
  handle: 'profile.test',
  displayName: 'Bluesky name',
  followersCount: 8_764,
  followsCount: 2_138,
  postsCount: 47_558,
  viewer: {
    knownFollowers: {
      count: 1,
      followers: [],
    },
  },
}

describe('mergeGlobalProfileCounts', () => {
  it('merges Bluesky counts into the routed profile', () => {
    expect(
      mergeGlobalProfileCounts(BLACKSKY_PROFILE, BLUESKY_PROFILE),
    ).toMatchObject({
      displayName: 'Blacksky name',
      followersCount: 8_764,
      followsCount: 2_138,
      postsCount: 47_558,
      viewer: {
        muted: true,
        knownFollowers: {
          count: 1,
        },
      },
    })
  })

  it('prefers each supplied cutover count while keeping Bluesky known followers', () => {
    expect(
      mergeGlobalProfileCounts(
        {
          ...BLACKSKY_PROFILE,
          cutoverCounts: {followersCount: 0, postsCount: 31},
        },
        BLUESKY_PROFILE,
      ),
    ).toMatchObject({
      followersCount: 0,
      followsCount: BLUESKY_PROFILE.followsCount,
      postsCount: 31,
      viewer: {
        muted: true,
        knownFollowers: BLUESKY_PROFILE.viewer?.knownFollowers,
      },
    })
  })

  it('keeps the routed counts when Bluesky has none', () => {
    expect(
      mergeGlobalProfileCounts(BLACKSKY_PROFILE, {
        did: 'did:plc:profile',
        handle: 'profile.test',
      }),
    ).toMatchObject({
      followersCount: 5_716,
      followsCount: 4_167,
      postsCount: 47_404,
      viewer: {muted: true},
    })
  })
})

describe('fetchBlueskyProfile', () => {
  it('reads the profile from the Bluesky appview', async () => {
    const call = jest.fn().mockResolvedValue(BLUESKY_PROFILE)
    const client = {call} as unknown as Client

    await expect(fetchBlueskyProfile(client, 'did:plc:profile')).resolves.toBe(
      BLUESKY_PROFILE,
    )
    expect(call).toHaveBeenCalledWith(
      app.bsky.actor.getProfile,
      {actor: 'did:plc:profile'},
      {service: 'did:web:api.bsky.app#bsky_appview'},
    )
  })
})
