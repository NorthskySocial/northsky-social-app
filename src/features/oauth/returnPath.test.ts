import {
  encodeReturnState,
  isSafeReturnPath,
  parseReturnState,
} from './returnPath'

describe('return path', () => {
  it('round-trips a safe path', () => {
    expect(parseReturnState(encodeReturnState('/profile/x/post/y'))).toBe(
      '/profile/x/post/y',
    )
  })

  it('carries nothing for the root', () => {
    expect(encodeReturnState('/')).toBeUndefined()
  })

  it.each(['//evil.example', '/\\evil', '/a?b', '/a#b', 'a/b', '/a\nb'])(
    'rejects %j',
    path => {
      expect(isSafeReturnPath(path)).toBe(false)
      expect(encodeReturnState(path)).toBeUndefined()
      expect(parseReturnState(JSON.stringify({returnTo: path}))).toBeUndefined()
    },
  )

  it('rejects paths that are too long and malformed state', () => {
    expect(isSafeReturnPath('/' + 'a'.repeat(512))).toBe(false)
    expect(parseReturnState('not json')).toBeUndefined()
    expect(parseReturnState(undefined)).toBeUndefined()
  })
})
