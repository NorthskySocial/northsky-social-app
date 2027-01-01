/*
 * Uses the real lex client, so these tests see the requests that would reach
 * the network. Env values and the public cutover client are fixed when the
 * module loads, so `load()` stubs `fetch` before requiring anything.
 */
import type * as Lex from '@atproto/lex'

import type * as Constants from '#/lib/constants'
import type * as LexClientModule from '#/lib/lexClient'
import type * as Lexicons from '#/lexicons'
import type * as AppViewCutover from '../appviewCutover'
import type * as CutoverMethods from '../cutoverMethods'
import type * as GlobalProfileCounts from '../globalProfileCounts'

const mockMethods: Record<string, string> = {}
// The real table, so tests that do not set a method see what ships.
const REAL_METHODS = (
  jest.requireActual('../cutoverMethods') as typeof CutoverMethods
).CUTOVER_METHODS
jest.mock('../cutoverMethods', () => ({CUTOVER_METHODS: mockMethods}))
// The app-wide manual mock of `multiformats/cid` has no `CID.asCID`, which
// lex needs to encode procedure input.
jest.unmock('multiformats/cid')
jest.mock('#/analytics/identifiers', () => ({
  getDeviceId: () => undefined,
  getSessionId: () => undefined,
}))

const CUTOVER_URL = 'https://cutover.test'
const CUTOVER_SERVICE = 'did:web:cutover.test#bsky_appview'
const ROUTED_SERVICE = 'did:web:routed.test#bsky_appview'
const LABELER = 'did:plc:labeler'
const ACTOR = 'did:plc:alice'

const GET_PROFILE = 'app.bsky.actor.getProfile'

type Sent = {url: string; proxy: string | null; headers: Headers}

function load({configured = true} = {}) {
  const sent: Sent[] = []
  let status = 200
  const respond = (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    sent.push({url, proxy: headers.get('atproto-proxy'), headers})
    const body =
      status !== 200
        ? {error: 'UpstreamFailure', message: 'down'}
        : url.includes('/app.bsky.graph.getMutes')
          ? {mutes: []}
          : url.includes('/app.bsky.graph.getFollows')
            ? {subject: {did: ACTOR, handle: 'alice.test'}, follows: []}
            : {did: ACTOR, handle: 'alice.test', followersCount: 9}
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: {'content-type': 'application/json'},
      }),
    )
  }
  // Clients capture `globalThis.fetch` when built, so stub it before requiring.
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input, init) =>
      respond(input instanceof Request ? input.url : String(input), init),
    )

  jest.resetModules()
  jest.replaceProperty(process, 'env', {
    ...process.env,
    EXPO_PUBLIC_CUTOVER_APPVIEW_DID: configured
      ? 'did:web:cutover.test'
      : undefined,
    EXPO_PUBLIC_CUTOVER_APPVIEW_URL: configured ? CUTOVER_URL : undefined,
  })
  const {Client} = require('@atproto/lex') as typeof Lex
  Client.configure({appLabelers: [LABELER]})
  const {app} = require('#/lexicons') as typeof Lexicons
  const {createLexClient} = require('#/lib/lexClient') as typeof LexClientModule
  const {BLUESKY_PROXY_HEADER} = require('#/lib/constants') as typeof Constants
  const {withAppviewCutover} =
    require('../appviewCutover') as typeof AppViewCutover
  const {fetchProfileWithCutoverCounts, mergeGlobalProfileCounts} =
    require('../globalProfileCounts') as typeof GlobalProfileCounts

  return {
    app,
    sent,
    BLUESKY_PROXY_HEADER,
    fetchProfileWithCutoverCounts,
    mergeGlobalProfileCounts,
    failWith(next: number) {
      status = next
    },
    signedIn: withAppviewCutover(
      createLexClient(
        {
          did: 'did:plc:viewer',
          fetchHandler: (path, init) =>
            respond(`https://pds.test${path}`, init),
        },
        {service: ROUTED_SERVICE},
      ),
    ),
    guest: withAppviewCutover(
      createLexClient({service: 'https://routed.test'}),
    ),
  }
}

beforeEach(() => {
  for (const nsid of Object.keys(mockMethods)) delete mockMethods[nsid]
  Object.assign(mockMethods, REAL_METHODS)
})
afterEach(() => jest.restoreAllMocks())

it('moves a live query for plain client.call users, through the PDS', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const {app, sent, signedIn} = load()
  await signedIn.call(app.bsky.actor.getProfile, {actor: ACTOR})

  expect(sent).toHaveLength(1)
  expect(sent[0].url).toMatch(/^https:\/\/pds\.test\//)
  expect(sent[0].proxy).toBe(CUTOVER_SERVICE)
  expect(sent[0].headers.get('atproto-accept-labelers')).toContain(
    `${LABELER};redact`,
  )
})

it('moves live calls made with xrpcSafe', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const {app, sent, signedIn} = load()
  await signedIn.xrpcSafe(app.bsky.actor.getProfile, {params: {actor: ACTOR}})
  expect(sent.map(r => r.proxy)).toEqual([CUTOVER_SERVICE])
})

it('moves live procedures, through the PDS for signed-in users', async () => {
  mockMethods['app.bsky.graph.muteActor'] = 'live'
  const {app, sent, signedIn} = load()
  await signedIn.call(app.bsky.graph.muteActor, {actor: ACTOR})
  expect(sent.map(r => r.proxy)).toEqual([CUTOVER_SERVICE])
})

it('leaves unlisted methods on the routed appview', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const {app, sent, signedIn} = load()
  await signedIn.call(app.bsky.graph.getFollows, {actor: ACTOR})
  await signedIn.call(app.bsky.actor.getProfile, {actor: ACTOR})
  expect(sent.map(r => r.proxy)).toEqual([ROUTED_SERVICE, CUTOVER_SERVICE])
})

it('moves mute reads and writes to the cutover appview together', async () => {
  const {app, sent, signedIn} = load()
  await signedIn.call(app.bsky.graph.muteActor, {actor: ACTOR})
  await signedIn.call(app.bsky.graph.unmuteActor, {actor: ACTOR})
  await signedIn.call(app.bsky.graph.getMutes, {})
  expect(sent.map(r => r.proxy)).toEqual([
    CUTOVER_SERVICE,
    CUTOVER_SERVICE,
    CUTOVER_SERVICE,
  ])
})
it('sends live guest calls to the cutover URL with labelers', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const {app, sent, guest} = load()
  await guest.call(app.bsky.actor.getProfile, {actor: ACTOR})

  expect(sent).toHaveLength(1)
  expect(sent[0].url.startsWith(`${CUTOVER_URL}/xrpc/`)).toBe(true)
  expect(sent[0].headers.get('atproto-accept-labelers')).toContain(
    `${LABELER};redact`,
  )
})

it('keeps calls that pin a service, but moves calls with other headers', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const {app, sent, signedIn} = load()
  const pinned = 'did:web:pinned.test#bsky_appview'
  const getProfile = app.bsky.actor.getProfile
  const params = {actor: ACTOR} as const
  await signedIn.call(getProfile, params, {service: pinned})
  await signedIn.call(getProfile, params, {headers: {'Atproto-Proxy': pinned}})
  await signedIn.call(getProfile, params, {headers: {'Accept-Language': 'en'}})

  expect(sent.map(r => r.proxy)).toEqual([pinned, pinned, CUTOVER_SERVICE])
  expect(sent[2].headers.get('accept-language')).toBe('en')
})

it('does not move live methods without configuration or under the E2E override', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const off = load({configured: false})
  await off.signedIn.call(off.app.bsky.actor.getProfile, {actor: ACTOR})
  expect(off.sent.map(r => r.proxy)).toEqual([ROUTED_SERVICE])

  jest.restoreAllMocks()
  const e2e = load()
  e2e.BLUESKY_PROXY_HEADER.set('did:web:e2e.test#bsky_appview')
  await e2e.signedIn.call(e2e.app.bsky.actor.getProfile, {actor: ACTOR})
  expect(e2e.sent.map(r => r.proxy)).toEqual([ROUTED_SERVICE])
})

it('surfaces a live failure without asking the routed appview', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const {app, sent, signedIn, failWith} = load()
  failWith(400)
  await expect(
    signedIn.call(app.bsky.actor.getProfile, {actor: ACTOR}),
  ).rejects.toThrow()
  expect(sent.map(r => r.proxy)).toEqual([CUTOVER_SERVICE])
})

it('leaves ordinary calls on the routed appview during a trial', async () => {
  mockMethods[GET_PROFILE] = 'trial'
  const {app, sent, signedIn} = load()
  await signedIn.call(app.bsky.actor.getProfile, {actor: ACTOR})
  expect(sent.map(r => r.proxy)).toEqual([ROUTED_SERVICE])
})

it('reads a live profile once and keeps its counts over Bluesky', async () => {
  mockMethods[GET_PROFILE] = 'live'
  const {
    sent,
    signedIn,
    fetchProfileWithCutoverCounts,
    mergeGlobalProfileCounts,
  } = load()
  const profile = await fetchProfileWithCutoverCounts(signedIn, ACTOR)
  expect(sent.map(r => r.proxy)).toEqual([CUTOVER_SERVICE])
  expect(
    mergeGlobalProfileCounts(profile, {...profile, followersCount: 500}),
  ).toMatchObject({followersCount: 9})
})
