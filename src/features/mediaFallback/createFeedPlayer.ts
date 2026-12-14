import {createVideoPlayer, type VideoSource} from 'expo-video'

import {primaryMediaUrl} from './routing'
import {type MediaFallbackSession} from './session'

function sourceUri(source: VideoSource) {
  if (typeof source === 'string') return source
  return typeof source === 'object' ? (source?.uri ?? '') : ''
}

/**
 * A pooled feed player that walks a video's routes after a failure. It reads
 * the session through `getSession` so a long-lived player follows the active
 * account's fallback eligibility instead of the one it was created under.
 */
export function createFeedPlayer(
  initial: string,
  getSession: () => MediaFallbackSession,
) {
  let source = getSession().preferredUrl(initial)
  // Routes already attempted for the video currently loaded.
  let request = {primary: primaryMediaUrl(source), tried: new Set([source])}
  const player = createVideoPlayer(source)
  player.addListener('sourceChange', event => {
    source = sourceUri(event.source)
    const primary = primaryMediaUrl(source)
    if (primary !== request.primary) request = {primary, tried: new Set()}
    request.tried.add(source)
  })
  player.addListener('statusChange', ({status}) => {
    const session = getSession()
    if (status === 'readyToPlay' && source !== request.primary) {
      session.rememberRead(request.primary)
    }
    if (status !== 'error' || !request.primary) return
    const next = session
      .routes(request.primary)
      .find(uri => !request.tried.has(uri))
    if (next) {
      request.tried.add(next)
      source = next
      player.replace(next)
    }
  })
  return player
}
