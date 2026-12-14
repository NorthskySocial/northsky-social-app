import {createElement} from 'react'

import {type app} from '#/lexicons'
import {getCustomRecordRenderer} from './registry'

/**
 * Renders a raw embed/record via a registered custom-lexicon renderer.
 *
 * Returns null when the embed has no `$type` or no renderer is registered for
 * it, which preserves upstream's behavior of rendering nothing for unknown
 * embeds.
 */
export function CustomRecordRenderer({
  embed,
}: {
  embed: app.bsky.feed.defs.PostView['embed']
}) {
  const $type = embedType(embed)
  const renderer = $type ? getCustomRecordRenderer($type) : undefined
  if (!renderer) return null

  // `renderer` is a stable reference retrieved from the registry, not a
  // component created during render, so dispatch via createElement.
  return createElement(renderer, {record: embed as Record<string, unknown>})
}

/**
 * Whether `CustomRecordRenderer` renders anything for an embed, so callers that
 * reserve space for embeds can skip ones nothing will fill.
 */
export function hasCustomRecordRenderer(
  embed: app.bsky.feed.defs.PostView['embed'],
): boolean {
  const $type = embedType(embed)
  return !!$type && !!getCustomRecordRenderer($type)
}

function embedType(
  embed: app.bsky.feed.defs.PostView['embed'],
): string | undefined {
  // Structural check instead of `embed?.$type`: the union's unknown-embed
  // member is not guaranteed to declare `$type`, so property access on the
  // whole union may not typecheck.
  return embed && '$type' in embed && typeof embed.$type === 'string'
    ? embed.$type
    : undefined
}
