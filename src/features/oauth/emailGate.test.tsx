import {describe, expect, it, jest} from '@jest/globals'
import {render} from '@testing-library/react-native'

import {BSKY_SERVICE} from '#/lib/constants'
import {type SessionAccount} from '#/state/session/types'

/*
 * A session that did not share the email has no `emailConfirmed`. The
 * verification gate must treat that as unverified (fail closed), so gated
 * features stay locked until the user shares the email or verifies it.
 */
let mockAccount: SessionAccount | undefined
jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: mockAccount}),
}))
jest.mock('#/state/queries/profile', () => ({
  useProfileQuery: () => ({data: {createdAt: '2025-06-01T00:00:00.000Z'}}),
}))
jest.mock('#/state/service-config', () => ({
  useCheckEmailConfirmed: () => true,
}))

import {Provider, useEmail} from '#/state/email-verification'

function needsVerification(account: SessionAccount): boolean {
  mockAccount = account
  let result: boolean | undefined
  function Probe() {
    result = useEmail().needsEmailVerification
    return null
  }
  render(
    <Provider>
      <Probe />
    </Provider>,
  )
  return !!result
}

const base: SessionAccount = {
  service: BSKY_SERVICE,
  did: 'did:plc:abc',
  handle: 'alice.test',
  isOauthSession: true,
}

describe('email verification gate', () => {
  it('stays closed for an OAuth session without the email', () => {
    expect(needsVerification(base)).toBe(true)
  })

  it('opens when the session reports a confirmed email', () => {
    expect(
      needsVerification({...base, email: 'a@b.test', emailConfirmed: true}),
    ).toBe(false)
  })
})
