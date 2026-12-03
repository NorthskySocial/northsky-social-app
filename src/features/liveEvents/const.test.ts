import {LIVE_EVENTS_ENABLED} from './const'

describe('live events config', () => {
  it('is disabled for Northsky', () => {
    expect(LIVE_EVENTS_ENABLED).toBe(false)
  })
})
