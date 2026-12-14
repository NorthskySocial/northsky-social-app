import {peekSignInNotice, setSignInNotice, takeSignInNotice} from './notice'

it('hands a notice out exactly once', () => {
  expect(peekSignInNotice()).toBeUndefined()
  setSignInNotice({kind: 'denied'})
  expect(peekSignInNotice()).toEqual({kind: 'denied'})
  expect(takeSignInNotice()).toEqual({kind: 'denied'})
  expect(takeSignInNotice()).toBeUndefined()
  expect(peekSignInNotice()).toBeUndefined()
})
