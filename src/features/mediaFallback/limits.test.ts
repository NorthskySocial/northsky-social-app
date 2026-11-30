import {type Client} from '@atproto/lex'
import {type I18n} from '@lingui/core'

import {UploadLimitError} from '#/lib/media/video/errors'
import {uploadVideo} from '#/lib/media/video/upload'
import {createVideoServiceClient} from '#/lib/media/video/util'
import {sendVideo} from './sendVideo'
import {MediaFallbackSession} from './session'

jest.mock('#/lib/media/video/multipart/upload', () => ({
  uploadVideoMultipart: jest.fn(),
}))
jest.mock('#/lib/media/video/util', () => ({
  ...jest.requireActual('#/lib/media/video/util'),
  createVideoServiceClient: jest.fn(),
}))
jest.mock('./sendVideo', () => ({sendVideo: jest.fn()}))

// Exercises the real getVideoUploadLimits; only the network edges are faked.
function setup(primaryLimits: object) {
  jest
    .mocked(createVideoServiceClient)
    .mockImplementation((_token, service) => {
      const limits =
        service === 'https://video.blacksky.community'
          ? {canUpload: true}
          : primaryLimits
      return {
        call: jest.fn().mockResolvedValue(limits),
      } as unknown as ReturnType<typeof createVideoServiceClient>
    })
  jest.mocked(sendVideo).mockResolvedValue({
    body: '{"jobId":"secondary"}',
    headers: {},
    status: 200,
  })
  return {
    mediaSession: new MediaFallbackSession('alice', true),
    client: {
      call: jest.fn().mockResolvedValue({token: 't'}),
    } as unknown as Client,
    i18n: {_: (m: {message?: string}) => m.message ?? ''} as unknown as I18n,
    did: 'did:plc:alice',
    dispatchUrl: 'https://pds.example.test',
    video: {uri: 'file:///clip.mp4', mimeType: 'video/mp4', size: 50},
    signal: new AbortController().signal,
    setProgress: jest.fn(),
  }
}

beforeEach(() => jest.clearAllMocks())

it('falls back to Blacksky when limits deny access with a structured code', async () => {
  await expect(
    uploadVideo(setup({canUpload: false, error: 'Forbidden'})),
  ).resolves.toEqual({
    jobId: 'secondary',
    service: 'https://video.blacksky.community',
  })
})

it('keeps ordinary quota failures on the primary service', async () => {
  await expect(
    uploadVideo(setup({canUpload: false, message: 'Daily limit reached'})),
  ).rejects.toEqual(new UploadLimitError('Daily limit reached'))
  expect(sendVideo).not.toHaveBeenCalled()
})
