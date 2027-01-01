import {app} from '#/lexicons'

/**
 * - `trial`: the routed appview still answers the call. Code that compares the
 *   two appviews may also read from the cutover appview, through
 *   `readAppviewCutover`. A method with no such code is unaffected.
 * - `live`: every call goes to the cutover appview, with no fallback.
 */
export type CutoverStage = 'trial' | 'live'

/**
 * The one place that decides which XRPC methods use the cutover appview. A
 * method that is not listed stays on the appview routed for the account. The
 * whole table is off unless both EXPO_PUBLIC_CUTOVER_APPVIEW_* values are set.
 *
 * Before making a method `live`:
 * - Move reads together with the writes they reflect, e.g. `getMutes` with
 *   `muteActor` and `unmuteActor`. Otherwise a write is not visible to the read.
 * - Look for calls that pin their own `service`, e.g. `searchRouting.ts`. A
 *   pinned call is never moved, so remove the pin as well.
 */
export const CUTOVER_METHODS: Partial<Record<string, CutoverStage>> = {
  [app.bsky.actor.getProfile.$nsid]: 'live',
  [app.bsky.graph.getMutes.$nsid]: 'live',
  [app.bsky.graph.muteActor.$nsid]: 'live',
  [app.bsky.graph.unmuteActor.$nsid]: 'live',
}
