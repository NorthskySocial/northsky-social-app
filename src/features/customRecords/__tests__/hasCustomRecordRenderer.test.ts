import {type app} from '#/lexicons'
import {hasCustomRecordRenderer} from '../CustomRecordRenderer'
import {_resetCustomRecords, registerCustomRecord} from '../registry'

type Embed = app.bsky.feed.defs.PostView['embed']

function DummyRenderer() {
  return null
}

beforeEach(() => {
  _resetCustomRecords()
})

describe('hasCustomRecordRenderer', () => {
  it('is false when there is no embed', () => {
    expect(hasCustomRecordRenderer(undefined)).toBe(false)
  })

  it('is false for an embed without a $type', () => {
    expect(hasCustomRecordRenderer({} as Embed)).toBe(false)
  })

  it('is false when nothing is registered for the $type', () => {
    expect(
      hasCustomRecordRenderer({$type: 'com.example.widget'} as Embed),
    ).toBe(false)
  })

  it('is true once a renderer is registered for the $type', () => {
    registerCustomRecord('com.example.widget', DummyRenderer)
    expect(
      hasCustomRecordRenderer({$type: 'com.example.widget'} as Embed),
    ).toBe(true)
  })
})
