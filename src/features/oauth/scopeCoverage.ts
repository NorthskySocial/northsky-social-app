/**
 * Which service audiences and methods a scope list authorizes. The OAuth
 * scope is a fixed list; this module lets a test ask whether a route the app
 * can take at runtime is covered by it, so a new appview, proxy or inbox
 * method fails a test instead of failing users with `ScopeMissingError`.
 */

import {decode} from './scopeEntry'

type ScopeParams = Map<string, string[]>

function parseParams(query: string | undefined): ScopeParams {
  const params: ScopeParams = new Map()
  if (!query) return params
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=')
    const key = decode(eq === -1 ? pair : pair.slice(0, eq))
    const value = eq === -1 ? '' : decode(pair.slice(eq + 1))
    params.set(key, [...(params.get(key) ?? []), value])
  }
  return params
}

function splitEntry(entry: string): {head: string; params: ScopeParams} {
  const queryAt = entry.indexOf('?')
  return queryAt === -1
    ? {head: entry, params: new Map()}
    : {
        head: entry.slice(0, queryAt),
        params: parseParams(entry.slice(queryAt + 1)),
      }
}

/** `include:<nsid>?aud=<service>` covers the permission set for `service`. */
export function coversInclude(
  entries: readonly string[],
  nsid: string,
  service: string,
): boolean {
  return entries.some(entry => {
    const {head, params} = splitEntry(entry)
    return head === `include:${nsid}` && params.get('aud')?.[0] === service
  })
}

/**
 * `rpc:<lxm>?aud=<service|*>` or `rpc?lxm=<a>&lxm=<b>&aud=<service|*>` covers
 * calling `lxm` with `service` as the audience.
 */
export function coversRpc(
  entries: readonly string[],
  lxm: string,
  service: string,
): boolean {
  return entries.some(entry => {
    const {head, params} = splitEntry(entry)
    if (head !== 'rpc' && !head.startsWith('rpc:')) return false
    const methods =
      head === 'rpc' ? (params.get('lxm') ?? []) : [head.slice('rpc:'.length)]
    const aud = params.get('aud')?.[0]
    return methods.includes(lxm) && (aud === '*' || aud === service)
  })
}

/** `repo:<collection>` lets the app write records of that collection. */
export function coversRepo(
  entries: readonly string[],
  collection: string,
): boolean {
  return entries.some(entry => {
    const {head, params} = splitEntry(entry)
    return (
      head === `repo:${collection}` ||
      (head === 'repo' && params.get('collection')?.includes(collection))
    )
  })
}
