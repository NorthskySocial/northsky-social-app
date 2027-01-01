import {type Client} from '@atproto/lex'
import {type AtIdentifierString} from '@atproto/syntax'

import type * as LexClientModule from '#/lib/lexClient'
import type * as Lexicons from '#/lexicons'
import type * as AppViewCutover from '../appviewCutover'
import type * as GlobalProfileCounts from '../globalProfileCounts'

let mockProxyOverride: string | undefined
jest.mock('#/lib/constants', () => ({
  BLUESKY_PROXY_HEADER: {
    get override() {
      return mockProxyOverride
    },
  },
}))
jest.mock('#/lib/lexClient', () => ({createLexClient: jest.fn()}))
jest.mock('../cutoverMethods', () => ({
  CUTOVER_METHODS: {'app.bsky.actor.getProfile': 'trial'},
}))

const ACTOR: AtIdentifierString = 'alice.test'
const CUTOVER_DID = 'did:web:cutover.test'
const CUTOVER_URL = 'https://cutover.test'
const profile = {did: 'did:plc:alice', handle: ACTOR}

/*
 * The public cutover client is built when the module loads, so the
 * `createLexClient` mock must return it before the module is required.
 */
function setup(configured: boolean, signedIn: boolean) {
  jest.replaceProperty(process, 'env', {
    ...process.env,
    EXPO_PUBLIC_CUTOVER_APPVIEW_DID: configured ? CUTOVER_DID : undefined,
    EXPO_PUBLIC_CUTOVER_APPVIEW_URL: configured ? CUTOVER_URL : undefined,
  })
  const xrpc = jest.fn().mockResolvedValue({body: profile})
  const publicXrpc = jest.fn().mockResolvedValue({body: profile})
  const call = jest.fn().mockResolvedValue(profile)
  const client = {
    call,
    did: signedIn ? 'did:plc:viewer' : undefined,
    xrpc,
  } as unknown as Client

  jest.resetModules()
  const {createLexClient} = require('#/lib/lexClient') as typeof LexClientModule
  jest.mocked(createLexClient).mockReturnValue({xrpc: publicXrpc} as never)
  const {readAppviewCutover} =
    require('../appviewCutover') as typeof AppViewCutover
  const {fetchProfileWithCutoverCounts} =
    require('../globalProfileCounts') as typeof GlobalProfileCounts

  return {
    call,
    xrpc,
    publicXrpc,
    client,
    read: readAppviewCutover,
    fetchProfile: fetchProfileWithCutoverCounts,
  }
}

afterEach(() => {
  mockProxyOverride = undefined
  jest.restoreAllMocks()
})

const {app} = jest.requireActual<typeof Lexicons>('#/lexicons')
const method = app.bsky.actor.getProfile
const options = {params: {actor: ACTOR}}

it('skips cutover with no configuration', async () => {
  const {client, read, xrpc} = setup(false, true)
  await expect(read(client, method, options)).resolves.toBeUndefined()
  expect(xrpc).not.toHaveBeenCalled()
})

it('proxies signed-in profile reads to the cutover service', async () => {
  const {client, read, xrpc} = setup(true, true)
  await expect(read(client, method, options)).resolves.toEqual({body: profile})
  expect(xrpc).toHaveBeenCalledWith(method, {
    ...options,
    service: 'did:web:cutover.test#bsky_appview',
  })
})

it('sends guest profile reads straight to the cutover URL', async () => {
  const {client, read, xrpc, publicXrpc} = setup(true, false)

  await expect(read(client, method, options)).resolves.toEqual({body: profile})
  expect(publicXrpc).toHaveBeenCalledWith(method, options)
  expect(xrpc).not.toHaveBeenCalled()
})

it('leaves fallback to the caller if the cutover fails', async () => {
  const {client, read, xrpc} = setup(true, true)
  xrpc.mockRejectedValueOnce(new Error('cutover AppView unavailable'))
  await expect(read(client, method, options)).resolves.toBeUndefined()
  expect(xrpc).toHaveBeenCalledTimes(1)
})

it('lets the caller continue if the cutover request stalls', async () => {
  const {client, read, xrpc} = setup(true, true)
  xrpc.mockImplementationOnce(() => new Promise<never>(() => undefined))
  jest.useFakeTimers()
  try {
    const pending = read(client, method, options)
    await jest.runAllTimersAsync()
    await expect(pending).resolves.toBeUndefined()
    expect(xrpc).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})

it('reads the trial where Promise.withResolvers is unavailable', async () => {
  const {client, read} = setup(true, true)
  const withResolvers = Promise.withResolvers
  Object.defineProperty(Promise, 'withResolvers', {
    value: undefined,
    configurable: true,
    writable: true,
  })
  try {
    await expect(read(client, method, options)).resolves.toEqual({
      body: profile,
    })
  } finally {
    Object.defineProperty(Promise, 'withResolvers', {
      value: withResolvers,
      configurable: true,
      writable: true,
    })
  }
})

it('ignores a guest connection failure after the cutover deadline', async () => {
  const {client, call, publicXrpc, fetchProfile} = setup(true, false)
  let rejectRequest: (error: Error) => void = () => undefined
  publicXrpc.mockImplementationOnce(
    () =>
      new Promise<never>((_, reject) => {
        rejectRequest = reject
      }),
  )

  jest.useFakeTimers()
  try {
    const pending = fetchProfile(client, ACTOR)
    await jest.runAllTimersAsync()
    await expect(pending).resolves.toBe(profile)
    expect(call).toHaveBeenCalledWith(method, options.params)
    rejectRequest(new Error('cutover host unreachable'))
    await expect(pending).resolves.toBe(profile)
  } finally {
    jest.useRealTimers()
  }
})

it('skips queries outside the allowlist', async () => {
  const {client, read, xrpc} = setup(true, true)
  await expect(
    read(client, app.bsky.actor.getProfiles, {params: {actors: [ACTOR]}}),
  ).resolves.toBeUndefined()
  expect(xrpc).not.toHaveBeenCalled()
})

it('keeps the existing E2E proxy override', async () => {
  const {client, read, xrpc} = setup(true, true)
  mockProxyOverride = 'did:web:e2e.test#bsky_appview'
  await expect(read(client, method, options)).resolves.toBeUndefined()
  expect(xrpc).not.toHaveBeenCalled()
})

it('skips cutover for an explicit service or custom headers', async () => {
  const {client, read, xrpc} = setup(true, true)
  await expect(
    read(client, method, {...options, service: null}),
  ).resolves.toBeUndefined()
  await expect(
    read(client, method, {...options, headers: {'x-test': 'example'}}),
  ).resolves.toBeUndefined()
  expect(xrpc).not.toHaveBeenCalled()
})
