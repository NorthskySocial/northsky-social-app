import {type PropsWithChildren} from 'react'
import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {createQueryKey} from '#/state/queries/util'
import {useAppview, useAppviewClient} from '#/state/session'
import {type app} from '#/lexicons'
import {type AppView, FALLBACK_APPVIEW} from '../appview'
import {useProfileWithGlobalCounts} from '../useProfileWithGlobalCounts'

jest.mock('#/state/session', () => ({
  useAppview: jest.fn(),
  useAppviewClient: jest.fn(),
}))

const BLACKSKY_APPVIEW: AppView = {
  url: 'https://api.blacksky.community',
  did: 'did:web:api.blacksky.community',
}

const ROUTED_PROFILE: app.bsky.actor.defs.ProfileViewDetailed = {
  did: 'did:plc:profile',
  handle: 'profile.test',
  followersCount: 5_716,
  followsCount: 4_167,
  postsCount: 47_404,
}

const BLUESKY_PROFILE: app.bsky.actor.defs.ProfileViewDetailed = {
  did: 'did:plc:profile',
  handle: 'profile.test',
  followersCount: 8_764,
  followsCount: 2_138,
  postsCount: 47_558,
}

function setup({appview, call}: {appview: AppView; call: jest.Mock}) {
  jest.mocked(useAppview).mockReturnValue(appview)
  jest.mocked(useAppviewClient).mockReturnValue({call} as never)
  const queryClient = new QueryClient({
    defaultOptions: {queries: {gcTime: Infinity, retry: false}},
  })
  const wrapper = ({children}: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return {wrapper, queryClient}
}

describe('useProfileWithGlobalCounts', () => {
  beforeAll(() => {
    notifyManager.setNotifyFunction(callback => {
      act(callback)
    })
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('overlays Bluesky counts on a Blacksky profile', async () => {
    const call = jest.fn().mockResolvedValue(BLUESKY_PROFILE)
    const {wrapper} = setup({appview: BLACKSKY_APPVIEW, call})

    const {result} = renderHook(
      () => useProfileWithGlobalCounts(ROUTED_PROFILE),
      {
        wrapper,
      },
    )

    await waitFor(() => expect(result.current?.followersCount).toBe(8_764))
    expect(result.current?.postsCount).toBe(47_558)
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('does not fetch when the appview is Bluesky', () => {
    const call = jest.fn()
    const {wrapper} = setup({appview: FALLBACK_APPVIEW, call})

    const {result} = renderHook(
      () => useProfileWithGlobalCounts(ROUTED_PROFILE),
      {
        wrapper,
      },
    )

    expect(result.current).toBe(ROUTED_PROFILE)
    expect(call).not.toHaveBeenCalled()
  })

  it('returns the routed profile when the Bluesky request fails', async () => {
    const call = jest.fn().mockRejectedValue(new Error('Bluesky unavailable'))
    const {wrapper, queryClient} = setup({appview: BLACKSKY_APPVIEW, call})

    const {result} = renderHook(
      () => useProfileWithGlobalCounts(ROUTED_PROFILE),
      {
        wrapper,
      },
    )

    await waitFor(() =>
      expect(
        queryClient.getQueryState(
          createQueryKey('global-profile-counts', {did: ROUTED_PROFILE.did}),
        )?.status,
      ).toBe('error'),
    )
    expect(call).toHaveBeenCalledTimes(1)
    expect(result.current).toBe(ROUTED_PROFILE)
  })

  it('returns the same object it was given when there is nothing to overlay', () => {
    const {wrapper} = setup({appview: FALLBACK_APPVIEW, call: jest.fn()})
    const shadowed = {...ROUTED_PROFILE}

    const {result, rerender} = renderHook(
      () => useProfileWithGlobalCounts(shadowed),
      {wrapper},
    )
    rerender({})

    expect(result.current).toBe(shadowed)
  })

  it('returns undefined without a profile', () => {
    const call = jest.fn()
    const {wrapper} = setup({appview: BLACKSKY_APPVIEW, call})

    const {result} = renderHook(() => useProfileWithGlobalCounts(undefined), {
      wrapper,
    })

    expect(result.current).toBeUndefined()
    expect(call).not.toHaveBeenCalled()
  })
})
