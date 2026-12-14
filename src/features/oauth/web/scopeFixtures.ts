import {OAUTH_SCOPE_ENTRIES} from '../config'
import {decode} from '../scopeEntry'

/*
 * What a token's `scope` looks like, derived from the authorization server
 * source (atproto `oauth-provider`, `LexiconManager.buildTokenScope`, main at
 * fec4a5d): every `include:<nsid>?aud=...` entry is replaced by the concrete
 * scopes of that permission set, and the remaining entries follow verbatim.
 * `include:` never appears in a granted scope. The expansions below are a
 * small sample of the real sets, in the shape `IncludeScope.toScopes` makes.
 */

function expandInclude(entry: string): string[] {
  const [head, query = ''] = entry.split('?')
  const aud = decode(new URLSearchParams(query).get('aud') ?? '')
  const encodedAud = aud.replace('#', '%23')
  if (head === 'include:app.bsky.authFullApp') {
    return [
      `rpc:app.bsky.feed.getTimeline?aud=${encodedAud}`,
      `rpc:app.bsky.actor.getProfile?aud=${encodedAud}`,
      'repo:app.bsky.feed.post?action=create&action=delete&action=update',
    ]
  }
  return [`rpc:chat.bsky.convo.listConvos?aud=${encodedAud}`]
}

/** The scope a server grants for `requested`, as `buildTokenScope` makes it. */
export function grantedScopeFor(
  requested: readonly string[] = OAUTH_SCOPE_ENTRIES,
): string {
  return [
    ...requested.filter(e => e.startsWith('include:')).flatMap(expandInclude),
    ...requested.filter(e => !e.startsWith('include:')),
  ].join(' ')
}
