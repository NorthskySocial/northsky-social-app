import {type ReactNode} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {renderHook} from '@testing-library/react-native'

import {
  useModerationInboxNotificationPreferencesQuery,
  useModerationInboxReportsQuery,
  useModerationInboxUnreadCountQuery,
} from '#/state/queries/moderation-inbox'
import {MODERATION_INBOX_ENABLED} from '#/brand/moderation'

const mockCall = jest.fn()

jest.mock('#/components/Toast', () => ({show: jest.fn()}))
jest.mock('#/state/session', () => ({
  useAppviewClient: () => ({call: mockCall}),
  useSession: () => ({
    hasSession: true,
    currentAccount: {did: 'did:plc:viewer'},
  }),
}))

function wrapper({children}: {children: ReactNode}) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  )
}

/*
 * The inbox reads from Bluesky's moderation service by default, so Northsky
 * keeps it off. Upstream removed its own flag, so this guards against a sync
 * quietly turning it back on.
 */
describe('moderation inbox', () => {
  it('is disabled', () => {
    expect(MODERATION_INBOX_ENABLED).toBe(false)
  })

  it.each<[string, () => {fetchStatus: string}]>([
    ['unread count', () => useModerationInboxUnreadCountQuery()],
    [
      'notification preferences',
      () => useModerationInboxNotificationPreferencesQuery(),
    ],
    ['reports', () => useModerationInboxReportsQuery('all')],
  ])('never requests the %s', (_name, hook) => {
    const {result} = renderHook(hook, {wrapper})
    expect(result.current.fetchStatus).toBe('idle')
    expect(mockCall).not.toHaveBeenCalled()
  })
})
