import {type Service} from '@atproto/lex'
import {type DidString} from '@atproto/syntax'
import {api} from '@bsky/sdk'

import {BRAND} from './config'

/**
 * A takedown is issued by the user's hosting provider (their PDS), which is
 * not necessarily Northsky, and an appeal has to reach that provider's own
 * moderation service rather than Bluesky's. This maps known PDS hosts to the
 * operator name, terms of service, and moderation service used by the
 * Takendown screen.
 */
export interface HostModerationInfo {
  /** Operator name, shown to the user. */
  name: string
  tosUrl: string
  modServiceDid: DidString
}

const BLUESKY: HostModerationInfo = {
  name: 'Bluesky Social',
  tosUrl: 'https://bsky.social/about/support/tos',
  modServiceDid: api.moderation.did,
}

/** Keyed by lower-case PDS hostname, i.e. `new URL(account.service).hostname`. */
const KNOWN_HOSTS = new Map<string, HostModerationInfo>([
  [
    'northsky.social',
    {
      name: 'Northsky Social',
      tosUrl: BRAND.termsOfServiceUrl,
      modServiceDid: 'did:plc:p2cxrw3ank4dzs55mpm6ohq4',
    },
  ],
  [
    /* `blacksky.social` has no DNS record; the PDS is served from blacksky.app */
    'blacksky.app',
    {
      name: 'Blacksky Algorithms',
      tosUrl: 'https://www.blackskyweb.xyz/about/support/tos',
      modServiceDid: 'did:plc:d2mkddsbmnrgr3domzg5qexf',
    },
  ],
  ['bsky.social', BLUESKY],
])

/**
 * Resolve the operator of the given account service URL. Unknown or
 * unparseable hosts fall back to Bluesky.
 */
export function getHostModerationInfo(
  serviceUrl: string | undefined,
): HostModerationInfo {
  if (serviceUrl) {
    try {
      const host = new URL(serviceUrl).hostname.toLowerCase()
      const known = KNOWN_HOSTS.get(host)
      if (known) {
        return known
      }
    } catch {}
  }
  return BLUESKY
}

/**
 * The labelers the app applies to every user, whatever their PDS. They are
 * always on and the user cannot unsubscribe from them. Northsky is listed
 * first so it is the first report target offered, ahead of Bluesky.
 *
 * An app labeler also gets server-side redaction authority, so it can take
 * content down for every user of the app. See AGENTS.md section 4.
 */
export const APP_LABELER_DIDS: DidString[] = [
  getHostModerationInfo(BRAND.pdsServiceUrl).modServiceDid,
  api.moderation.did,
]

/**
 * The per-call proxy target for the moderation service of the given PDS host,
 * for the `service` option of `client.call`.
 */
export function getHostModServiceProxy(
  serviceUrl: string | undefined,
): Service {
  const {modServiceDid} = getHostModerationInfo(serviceUrl)
  return `${modServiceDid}#atproto_labeler`
}

/**
 * Whether the Moderation Inbox (`tools.ozone.inbox`) is offered.
 *
 * Upstream made the inbox permanent, but it reads reports and account notices
 * from the moderation service in `MOD_PROXY_SERVICE`, which defaults to
 * Bluesky's. Northsky's own moderation would not appear in it, so it stays off
 * until it can target the service that actually moderates the account. While
 * false, no inbox query runs, so no unread badge can show, and every inbox
 * route renders as not found.
 */
export const MODERATION_INBOX_ENABLED = false
