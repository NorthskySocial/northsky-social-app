import {createVideoPlayer} from 'expo-video'

import {createFeedPlayer} from './createFeedPlayer'
import {MediaFallbackSession} from './session'

jest.mock('expo-video', () => ({createVideoPlayer: jest.fn()}))

const video = 'https://video.bsky.app/watch/did%3Aplc%3Aa/blob/playlist.m3u8'
const alternate =
  'https://video.blacksky.community/stream/did%3Aplc%3Aa/blob/playlist.m3u8'
const other = video.replace('blob', 'other')

type Listener = (event: {source?: string; status?: string}) => void

type FakePlayer = {
  addListener: (name: string, fn: Listener) => void
  replace: jest.Mock<void, [string]>
  load: (source: string) => void
  status: (status: string) => void
}

function fakePlayer() {
  const listeners: Record<string, Listener> = {}
  const player: FakePlayer = {
    addListener: (name, fn) => void (listeners[name] = fn),
    replace: jest.fn((source: string) => player.load(source)),
    load: source => listeners.sourceChange({source}),
    status: status => listeners.statusChange({status}),
  }
  jest
    .mocked(createVideoPlayer)
    .mockReturnValue(player as unknown as ReturnType<typeof createVideoPlayer>)
  return player
}

it('walks every route once per video, including back from a preferred alternate', () => {
  const session = new MediaFallbackSession('alice', true)
  session.rememberRead(video)
  const player = fakePlayer()
  createFeedPlayer(video, () => session)
  expect(createVideoPlayer).toHaveBeenCalledWith(alternate)
  player.status('error')
  expect(player.replace).toHaveBeenLastCalledWith(video)
  player.status('error')
  expect(player.replace).toHaveBeenCalledTimes(1)

  // A new video starts with a fresh set of routes.
  player.load(other)
  player.status('error')
  expect(player.replace).toHaveBeenLastCalledWith(
    alternate.replace('blob', 'other'),
  )
})

it('follows the current session rather than the one it was created with', () => {
  let session = new MediaFallbackSession('alice', false)
  const player = fakePlayer()
  createFeedPlayer(video, () => session)
  session = new MediaFallbackSession('alice', true)
  player.status('error')
  expect(player.replace).toHaveBeenLastCalledWith(alternate)
  player.status('readyToPlay')
  expect(session.preferredUrl(other)).toBe(alternate.replace('blob', 'other'))

  session = new MediaFallbackSession('bob', false)
  player.load(other)
  player.status('error')
  expect(player.replace).toHaveBeenCalledTimes(1)
})
