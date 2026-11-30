import {act, renderHook} from '@testing-library/react-native'

import {MediaFallbackContext} from './context'
import {MediaFallbackSession} from './session'
import {useMediaFallback} from './useMediaFallback'

const image =
  'https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:alice/a@jpeg'
const alternate = image.replace('cdn.bsky.app', 'cdn.coffeencode.cc')

function render(session: MediaFallbackSession) {
  return renderHook(() => useMediaFallback(image), {
    wrapper: ({children}) => (
      <MediaFallbackContext.Provider value={session}>
        {children}
      </MediaFallbackContext.Provider>
    ),
  })
}

it('tries the alternate once after the primary fails', () => {
  const {result} = render(new MediaFallbackSession('alice', true))
  expect(result.current.uri).toBe(image)
  act(() => void expect(result.current.retry()).toBe(true))
  expect(result.current.uri).toBe(alternate)
  act(() => void expect(result.current.retry()).toBe(false))
})

it('falls back to the primary when a preferred alternate fails', () => {
  const session = new MediaFallbackSession('alice', true)
  session.rememberRead(image)
  const {result} = render(session)
  expect(result.current.uri).toBe(alternate)
  act(() => void expect(result.current.retry()).toBe(true))
  expect(result.current.uri).toBe(image)
  act(() => void expect(result.current.retry()).toBe(false))
  // A working primary does not discard the remembered alternate.
  expect(session.preferredUrl(image)).toBe(alternate)
})

it('never retries when fallback is disabled', () => {
  const {result} = render(new MediaFallbackSession('alice', false))
  act(() => void expect(result.current.retry()).toBe(false))
  expect(result.current.uri).toBe(image)
})
