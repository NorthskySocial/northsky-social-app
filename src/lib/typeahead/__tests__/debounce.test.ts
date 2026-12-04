import {
  debounceLatest,
  TypeaheadSupersededError,
  waitForTypingPause,
} from '../debounce'

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('waitForTypingPause', () => {
  it('resolves after the interval', async () => {
    const onDone = jest.fn()
    const promise = waitForTypingPause(new AbortController().signal).then(
      onDone,
    )
    await jest.advanceTimersByTimeAsync(149)
    expect(onDone).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    await promise
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('rejects when the signal aborts before the interval ends', async () => {
    const controller = new AbortController()
    const promise = waitForTypingPause(controller.signal)
    const assertion = expect(promise).rejects.toBeInstanceOf(
      TypeaheadSupersededError,
    )
    await jest.advanceTimersByTimeAsync(50)
    controller.abort()
    await assertion
  })

  it('rejects at once when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(waitForTypingPause(controller.signal)).rejects.toBeInstanceOf(
      TypeaheadSupersededError,
    )
  })
})

describe('debounceLatest', () => {
  it('collapses a burst into one call with the last argument', async () => {
    const fn = jest.fn((arg: string) => Promise.resolve(`result:${arg}`))
    const debounced = debounceLatest(fn)

    const first = debounced('a')
    await jest.advanceTimersByTimeAsync(50)
    const second = debounced('ab')
    await jest.advanceTimersByTimeAsync(50)
    const third = debounced('abc')
    await jest.advanceTimersByTimeAsync(150)

    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('abc')
    await expect(Promise.all([first, second, third])).resolves.toEqual([
      'result:abc',
      'result:abc',
      'result:abc',
    ])
  })

  it('calls fn twice for calls more than the interval apart', async () => {
    const fn = jest.fn((arg: string) => Promise.resolve(arg))
    const debounced = debounceLatest(fn)

    const first = debounced('a')
    await jest.advanceTimersByTimeAsync(200)
    const second = debounced('b')
    await jest.advanceTimersByTimeAsync(200)

    expect(fn).toHaveBeenCalledTimes(2)
    await expect(first).resolves.toBe('a')
    await expect(second).resolves.toBe('b')
  })

  it('rejects every caller in the burst when fn rejects', async () => {
    const error = new Error('boom')
    const debounced = debounceLatest((_arg: string) => Promise.reject(error))

    const first = debounced('a')
    const second = debounced('ab')
    const assertions = Promise.all([
      expect(first).rejects.toBe(error),
      expect(second).rejects.toBe(error),
    ])
    await jest.advanceTimersByTimeAsync(150)
    await assertions
  })
})
