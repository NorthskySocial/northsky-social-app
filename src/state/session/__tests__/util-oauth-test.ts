import {PasswordSession} from '@atproto/lex-password-session'
import {describe, expect, it, jest} from '@jest/globals'

import {createTemporaryClientsAndResume} from '../util'

const resume = jest.spyOn(PasswordSession, 'resume')

describe('createTemporaryClientsAndResume', () => {
  it('skips OAuth accounts, which have no tokens to resume with', async () => {
    const clients = await createTemporaryClientsAndResume([
      {
        service: 'https://northsky.social/',
        did: 'did:plc:abc',
        handle: 'a.test',
        isOauthSession: true,
      },
    ])
    expect(clients).toEqual([])
    expect(resume).not.toHaveBeenCalled()
  })
})
