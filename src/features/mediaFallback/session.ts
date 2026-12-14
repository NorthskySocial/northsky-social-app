import {fallbackMediaUrl} from './routing'

export class MediaFallbackSession {
  preferBlackskyUploads = false
  private preferredOrigins = new Set<string>()

  constructor(
    readonly did: string | undefined,
    readonly enabled: boolean,
  ) {}

  alternateUrl(uri: string) {
    return this.enabled ? fallbackMediaUrl(uri) : undefined
  }

  /**
   * Every route for a public URL, most preferred first. A remembered alternate
   * leads, but the primary stays available in case the alternate fails.
   */
  routes(primary: string) {
    const alternate = this.alternateUrl(primary)
    if (!alternate) return [primary]
    return this.preferredOrigins.has(new URL(alternate).origin)
      ? [alternate, primary]
      : [primary, alternate]
  }

  preferredUrl(uri: string) {
    return this.routes(uri)[0]
  }

  rememberRead(primary: string) {
    const alternate = this.alternateUrl(primary)
    if (alternate) this.preferredOrigins.add(new URL(alternate).origin)
  }
}
