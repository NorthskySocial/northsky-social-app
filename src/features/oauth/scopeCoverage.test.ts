import {AI_PREFERENCES_COLLECTION} from '#/lib/ai-preferences'
import {
  CHAT_PROXY_SERVICE,
  MOD_PROXY_SERVICE,
  VIDEO_SERVICE_DID,
} from '#/lib/constants'
import {KNOWN_APPVIEWS} from '#/brand/appview'
import {BRAND} from '#/brand/config'
import {getHostModServiceProxy} from '#/brand/moderation'
import {TRANSFER_ENDPOINTS} from '#/features/appViewTransfer/endpoints'
import {
  PACK_COLLECTION,
  PACK_ITEM_COLLECTION,
} from '#/features/bluemoji/packs/types'
import {BLUEMOJI_ITEM_COLLECTION} from '#/features/bluemoji/types'
import {com, tools} from '#/lexicons'
import {OAUTH_SCOPE_ENTRIES} from './config'
import {coversInclude, coversRepo, coversRpc} from './scopeCoverage'

const entries = OAUTH_SCOPE_ENTRIES

describe('appview audiences', () => {
  it.each(KNOWN_APPVIEWS.map(a => [a.did, a] as const))(
    'covers %s and its search proxy',
    (_did, appview) => {
      expect(
        coversInclude(
          entries,
          'app.bsky.authFullApp',
          `${appview.did}#bsky_appview`,
        ),
      ).toBe(true)
      if (appview.searchProxyDid) {
        expect(
          coversInclude(
            entries,
            'app.bsky.authFullApp',
            `${appview.searchProxyDid}#bsky_appview`,
          ),
        ).toBe(true)
      }
    },
  )

  it('covers both transfer endpoints', () => {
    for (const endpoint of TRANSFER_ENDPOINTS) {
      expect(
        coversInclude(
          entries,
          'app.bsky.authFullApp',
          `${endpoint.did}#bsky_appview`,
        ),
      ).toBe(true)
    }
  })

  it('does not cover an appview the app cannot route to', () => {
    expect(
      coversInclude(
        entries,
        'app.bsky.authFullApp',
        'did:web:example.com#bsky_appview',
      ),
    ).toBe(false)
  })

  it('does not cover the notification service (known gap, native only)', () => {
    expect(
      coversInclude(
        entries,
        'app.bsky.authFullApp',
        `${KNOWN_APPVIEWS[0].did}#bsky_notif`,
      ),
    ).toBe(false)
  })
})

describe('chat', () => {
  it('covers the chat proxy service', () => {
    expect(
      coversInclude(
        entries,
        'chat.bsky.authFullChatClient',
        CHAT_PROXY_SERVICE,
      ),
    ).toBe(true)
  })
})

describe('moderation', () => {
  it('covers reports to every labeler the app can address', () => {
    for (const service of [
      MOD_PROXY_SERVICE,
      getHostModServiceProxy(BRAND.pdsServiceUrl),
      'did:plc:abcdefghijklmnopqrstuvwx#atproto_labeler',
    ]) {
      expect(
        coversRpc(entries, 'com.atproto.moderation.createReport', service),
      ).toBe(true)
    }
  })

  /*
   * listNotifications exists in the lexicons but nothing calls it, so the
   * scope does not list it. Any other inbox method added by an upstream sync
   * fails here until the scope is reviewed.
   */
  const NOT_CALLED = new Set(['tools.ozone.inbox.listNotifications'])
  const inboxMethods = Object.values(tools.ozone.inbox as object)
    .filter(
      (m: unknown): m is {$nsid: string; main: unknown} =>
        typeof m === 'object' && m !== null && '$nsid' in m && 'main' in m,
    )
    .map(m => m.$nsid)

  it('finds the inbox methods in the lexicons', () => {
    expect(inboxMethods.length).toBeGreaterThan(5)
  })

  it.each(inboxMethods.filter(nsid => !NOT_CALLED.has(nsid)))(
    'covers %s on any labeler',
    nsid => {
      expect(
        coversRpc(
          entries,
          nsid,
          'did:plc:abcdefghijklmnopqrstuvwx#atproto_labeler',
        ),
      ).toBe(true)
    },
  )
})

describe('other services', () => {
  it('covers feed feedback for any feed generator', () => {
    expect(
      coversRpc(
        entries,
        'app.bsky.feed.sendInteractions',
        'did:web:feed.example#bsky_fg',
      ),
    ).toBe(true)
  })

  it('covers video uploads for every video service the app uses', () => {
    const pdsHostDid = `did:web:${new URL(BRAND.pdsServiceUrl).host}`
    for (const service of [
      VIDEO_SERVICE_DID,
      BRAND.fallbackVideoDid,
      pdsHostDid,
    ]) {
      expect(coversRpc(entries, 'com.atproto.repo.uploadBlob', service)).toBe(
        true,
      )
      expect(
        coversRpc(entries, 'app.bsky.video.getUploadLimits', service),
      ).toBe(true)
    }
  })
})

describe('records', () => {
  it.each([
    BLUEMOJI_ITEM_COLLECTION,
    PACK_COLLECTION,
    PACK_ITEM_COLLECTION,
    AI_PREFERENCES_COLLECTION,
    com.germnetwork.declaration.$nsid,
  ])('covers writes to %s', collection => {
    expect(coversRepo(entries, collection)).toBe(true)
  })
})
