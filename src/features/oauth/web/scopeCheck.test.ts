import {OAUTH_SCOPE_ENTRIES} from '../config'
import {
  findMissingScopes,
  hasTransitionScope,
  normalizeScopeEntry,
  parseScopeMissing,
} from './scopeCheck'
import {grantedScopeFor} from './scopeFixtures'

describe('normalizeScopeEntry', () => {
  it('sorts and decodes query parameters', () => {
    expect(normalizeScopeEntry('rpc?lxm=b&lxm=a&aud=*')).toBe(
      normalizeScopeEntry('rpc?aud=*&lxm=a&lxm=b'),
    )
    expect(
      normalizeScopeEntry('include:x?aud=did:web:api.bsky.app%23bsky_appview'),
    ).toBe(
      normalizeScopeEntry('include:x?aud=did:web:api.bsky.app#bsky_appview'),
    )
  })

  it('leaves entries without parameters alone', () => {
    expect(normalizeScopeEntry('atproto')).toBe('atproto')
  })
})

describe('findMissingScopes', () => {
  const granted = grantedScopeFor()

  it('accepts a grant the way the server issues it: includes expanded', () => {
    expect(granted).not.toContain('include:')
    expect(granted).toContain('rpc:app.bsky.feed.getTimeline')
    expect(findMissingScopes(granted, OAUTH_SCOPE_ENTRIES)).toEqual([])
  })

  it('does not look for include entries in the grant', () => {
    const withoutAnyInclude = granted
      .split(' ')
      .filter(e => !e.startsWith('include:'))
      .join(' ')
    expect(withoutAnyInclude).toBe(granted)
    expect(
      findMissingScopes(withoutAnyInclude, [
        'include:app.bsky.authFullApp?aud=did:web:api.bsky.app%23bsky_appview',
      ]),
    ).toEqual([])
  })

  it('accepts reordered parameters inside the long rpc entry', () => {
    const rpc = OAUTH_SCOPE_ENTRIES.find(e => e.startsWith('rpc?'))!
    const [, query] = rpc.split('?')
    const reordered = `rpc?${query.split('&').reverse().join('&')}`
    const reorderedGrant = granted.replace(rpc, reordered)
    expect(reorderedGrant).not.toBe(granted)
    expect(findMissingScopes(reorderedGrant, OAUTH_SCOPE_ENTRIES)).toEqual([])
  })

  it('ignores the optional email permission and reports other missing entries', () => {
    const withoutEmail = granted.replace('account:email?action=manage', '')
    expect(findMissingScopes(withoutEmail, OAUTH_SCOPE_ENTRIES)).toEqual([])
    const withoutHandle = granted.replace('identity:handle', '')
    expect(findMissingScopes(withoutHandle, OAUTH_SCOPE_ENTRIES)).toEqual([
      'identity:handle',
    ])
  })

  it('still reports a missing non-include entry', () => {
    expect(
      findMissingScopes(granted, [
        ...OAUTH_SCOPE_ENTRIES,
        'repo:app.bsky.feed.post?action=create',
      ]),
    ).toEqual(['repo:app.bsky.feed.post?action=create'])
  })
})

describe('hasTransitionScope', () => {
  it('detects transition entries', () => {
    expect(hasTransitionScope('atproto transition:generic')).toBe(true)
    expect(hasTransitionScope(grantedScopeFor())).toBe(false)
  })
})

describe('parseScopeMissing', () => {
  /*
   * Shape from the atproto source (main at fec4a5d): `ScopeMissingError` has
   * status 403 and `xrpc-server` answers with its class name and message.
   */
  const body = {
    error: 'ScopeMissingError',
    message:
      'Missing required scope "rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app#bsky_appview"',
  }

  it('reads the scope name from a 403 ScopeMissingError', () => {
    expect(parseScopeMissing(403, body)).toBe(
      'rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app#bsky_appview',
    )
  })

  it('reports unknown when only the code matches', () => {
    expect(parseScopeMissing(403, {error: 'ScopeMissingError'})).toBe('unknown')
  })

  it('ignores other responses', () => {
    expect(parseScopeMissing(403, {error: 'Forbidden'})).toBeUndefined()
    expect(parseScopeMissing(401, body)).toBeUndefined()
    expect(parseScopeMissing(403, 'nope')).toBeUndefined()
  })
})
