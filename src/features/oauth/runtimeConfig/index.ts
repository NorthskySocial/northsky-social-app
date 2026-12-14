import {type OAuthRuntimeConfig} from '../types'

/**
 * Native builds have no OAuth sign-in. On web the server writes this config
 * into the page (see `index.web.ts`).
 */
export function getOAuthRuntimeConfig(): OAuthRuntimeConfig | undefined {
  return undefined
}
