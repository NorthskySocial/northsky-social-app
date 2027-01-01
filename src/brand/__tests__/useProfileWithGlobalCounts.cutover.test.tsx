import {type PropsWithChildren} from 'react'
import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {useAppview, useAppviewClient} from '#/state/session'
import {type app} from '#/lexicons'
import {FALLBACK_APPVIEW} from '../appview'
import {type ProfileWithCutoverCounts} from '../globalProfileCounts'
import {useProfileWithGlobalCounts} from '../useProfileWithGlobalCounts'

/*
 * The cutover gate reads its env at module load, so it is mocked here rather
 * than in useProfileWithGlobalCounts.test.tsx, where the cutover fetch tests
 * need the real module.
 */
jest.mock('../appviewCutover', () => ({
  ...jest.requireActual('../appviewCutover'),
  isCutoverLive: () => true,
}))
jest.mock('#/state/session', () => ({
  useAppview: jest.fn(),
  useAppviewClient: jest.fn(),
}))

const ROUTED_PROFILE: app.bsky.actor.defs.ProfileViewDetailed = {
  did: 'did:plc:profile',
  handle: 'profile.test',
  followersCount: 5_716,
  followsCount: 4_167,
  postsCount: 47_404,
  viewer: {muted: true},
  associated: {lists: 2},
}

const BLUESKY_PROFILE: app.bsky.actor.defs.ProfileViewDetailed = {
  did: 'did:plc:profile',
  handle: 'profile.test',
  followersCount: 8_764,
  followsCount: 2_138,
  postsCount: 47_558,
  viewer: {knownFollowers: {count: 1, followers: []}},
}

beforeAll(() => {
  notifyManager.setNotifyFunction(callback => {
    act(callback)
  })
})

it('fills counts a live cutover omits from Bluesky, on a Bluesky account', async () => {
  const profile: ProfileWithCutoverCounts = {
    ...ROUTED_PROFILE,
    cutoverCounts: {followersCount: 5_716, followsCount: 4_167},
  }
  const call = jest.fn().mockResolvedValue(BLUESKY_PROFILE)
  jest.mocked(useAppview).mockReturnValue(FALLBACK_APPVIEW)
  jest.mocked(useAppviewClient).mockReturnValue({call} as never)
  const queryClient = new QueryClient({
    defaultOptions: {queries: {gcTime: Infinity, retry: false}},
  })
  const wrapper = ({children}: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )

  const {result} = renderHook(() => useProfileWithGlobalCounts(profile), {
    wrapper,
  })

  await waitFor(() =>
    expect(result.current?.viewer?.knownFollowers?.count).toBe(1),
  )
  expect(result.current?.followersCount).toBe(5_716)
  expect(result.current?.postsCount).toBe(47_558)
  expect(call).toHaveBeenCalledTimes(1)
})
