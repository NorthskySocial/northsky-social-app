import {
  type Client,
  getMain,
  type Main,
  type Procedure,
  type Query,
  type XrpcOptions,
  type XrpcResponse,
} from '@atproto/lex'
import {type DidString} from '@atproto/syntax'

import {BLUESKY_PROXY_HEADER} from '#/lib/constants'
import {createLexClient} from '#/lib/lexClient'
import {logger} from '#/logger'
import {CUTOVER_METHODS, type CutoverStage} from './cutoverMethods'

const cutoverDid = (
  process.env.EXPO_PUBLIC_CUTOVER_APPVIEW_DID as string | undefined
)?.trim()
const cutoverUrl = (
  process.env.EXPO_PUBLIC_CUTOVER_APPVIEW_URL as string | undefined
)?.trim()
const cutoverService = `${cutoverDid as DidString}#bsky_appview` as const

/**
 * Logged-out requests go directly to the cutover host. This client uses plain
 * `fetch`, so its failures stay out of the app-wide network reachability
 * signal. Building it does no network I/O.
 */
const publicCutoverClient = cutoverUrl
  ? createLexClient({service: cutoverUrl})
  : undefined

// The optional count read must not hold up the existing profile indefinitely.
const CUTOVER_DEADLINE_MS = 1_500

/** The method's stage, or undefined while cutover is off. */
function getCutoverStage(
  method: Main<Query | Procedure>,
): CutoverStage | undefined {
  if (!cutoverDid || !cutoverUrl || BLUESKY_PROXY_HEADER.override) return
  return CUTOVER_METHODS[getMain(method).nsid]
}

/** Whether ordinary calls to this method go to the cutover appview. */
export function isCutoverLive(method: Main<Query | Procedure>): boolean {
  return getCutoverStage(method) === 'live'
}

/** A call that names its own service must reach that service. */
function isPinned(options: XrpcOptions): boolean {
  return (
    options.service !== undefined ||
    (options.headers !== undefined &&
      new Headers(options.headers).has('atproto-proxy'))
  )
}

type Send = (
  method: Main<Query | Procedure>,
  options?: XrpcOptions,
) => Promise<unknown>

/**
 * Send `live` methods to the cutover appview for every caller of this client.
 * `client.call` is built on `client.xrpc`, so call sites need no changes.
 *
 * Apply it to appview clients only. Account-host and chat clients must keep
 * their own targets.
 */
export function withAppviewCutover(client: Client): Client {
  const route = (key: 'xrpc' | 'xrpcSafe'): Send => {
    const send = client[key].bind(client) as Send
    return (method, options = {}) => {
      if (!isCutoverLive(method) || isPinned(options)) {
        return send(method, options)
      }
      if (client.did) {
        return send(method, {...options, service: cutoverService})
      }
      const publicClient = publicCutoverClient
      if (!publicClient) return send(method, options)
      return (publicClient[key].bind(publicClient) as Send)(method, options)
    }
  }
  return Object.assign(client, {
    xrpc: route('xrpc'),
    xrpcSafe: route('xrpcSafe'),
  })
}

/**
 * Read a `trial` method from the cutover appview. Resolves to undefined when
 * there is no answer to use. The caller owns its legacy fallback.
 */
export async function readAppviewCutover<const M extends Query>(
  client: Client,
  method: Main<M>,
  options: XrpcOptions<M>,
): Promise<XrpcResponse<M> | undefined> {
  if (
    getCutoverStage(method) !== 'trial' ||
    options.service !== undefined ||
    options.headers !== undefined
  ) {
    return
  }

  const request = client.did
    ? client.xrpc(method, Object.assign({}, options, {service: cutoverService}))
    : publicCutoverClient?.xrpc(method, options)
  if (!request) return

  // The executor runs synchronously, so `cancelDeadline` is set before `finally` calls it.
  let cancelDeadline = () => {}
  const deadline = new Promise<never>((_, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Cutover deadline exceeded')),
      CUTOVER_DEADLINE_MS,
    )
    cancelDeadline = () => clearTimeout(timer)
  })

  try {
    /*
     * The late request is left to finish. Aborting it would make the session's
     * `networkAwareFetch` report the app as offline.
     */
    return await Promise.race([request, deadline])
  } catch (error) {
    // The existing route supplies the data during a cutover outage.
    logger.warn('appview cutover: trial read failed', {
      method: getMain(method).nsid,
      safeMessage: error,
    })
  } finally {
    cancelDeadline()
  }
}
