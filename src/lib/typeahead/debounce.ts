/**
 * How long typeahead waits for typing to pause before it asks a service.
 * Each lookup can cost several appview requests, and only the result for the
 * last keystroke is shown.
 */
export const TYPEAHEAD_DEBOUNCE_MS = 150

/** Thrown when a newer keystroke replaced a lookup before it was sent. */
export class TypeaheadSupersededError extends Error {
  constructor() {
    super('Typeahead lookup superseded')
    this.name = 'TypeaheadSupersededError'
  }
}

/**
 * Resolves after the debounce interval. Rejects as soon as `signal` aborts.
 *
 * For a `useQuery` query function: TanStack Query aborts the signal when the
 * query key changes, so a lookup for a superseded keystroke stops here and
 * sends nothing.
 */
export function waitForTypingPause(
  signal: AbortSignal,
  ms: number = TYPEAHEAD_DEBOUNCE_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new TypeaheadSupersededError())
      return
    }
    const onAbort = () => {
      clearTimeout(timeout)
      reject(new TypeaheadSupersededError())
    }
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, {once: true})
  })
}

/**
 * Wraps `fn` in a trailing debounce. Calls made within the interval collapse
 * into one call with the last argument, and every caller receives that
 * call's result.
 *
 * For callers that cannot be aborted, such as the web composer, which awaits
 * one lookup per keystroke.
 */
export function debounceLatest<Arg, Result>(
  fn: (arg: Arg) => Promise<Result>,
  ms: number = TYPEAHEAD_DEBOUNCE_MS,
): (arg: Arg) => Promise<Result> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  let waiters: {
    resolve: (result: Result) => void
    reject: (error: unknown) => void
  }[] = []

  return arg =>
    new Promise<Result>((resolve, reject) => {
      waiters.push({resolve, reject})
      clearTimeout(timeout)
      timeout = setTimeout(() => {
        const settled = waiters
        waiters = []
        fn(arg).then(
          result => settled.forEach(waiter => waiter.resolve(result)),
          (error: unknown) => settled.forEach(waiter => waiter.reject(error)),
        )
      }, ms)
    })
}
