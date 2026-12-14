/*
 * The web entry point pulls in the whole session layer; only its export list
 * matters here, so the implementation modules are replaced.
 */
jest.mock('../web/bundle', () => ({
  createOAuthSessionBundle: jest.fn(),
  refreshOAuthAccount: jest.fn(),
  resumeOAuthSessionBundle: jest.fn(),
}))
jest.mock('../web/client', () => ({
  isOAuthAvailable: jest.fn(),
  revokeOAuthSession: jest.fn(),
  startOAuthSignIn: jest.fn(),
}))

it('exports the same names on native and web', () => {
  const web = Object.keys(require('./index.web')).sort()
  const native = Object.keys(require('./index')).sort()
  expect(web.length).toBeGreaterThan(0)
  expect(native).toEqual(web)
})
