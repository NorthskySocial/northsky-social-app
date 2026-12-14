/**
 * A message the sign-in screen shows once, set by code that cannot render it
 * itself: the OAuth callback (which runs before the app mounts) and the
 * account settings (which sign out to reach the password form).
 */
export type SignInNotice = {
  kind: 'scope-refused' | 'denied' | 'failed' | 'password-required'
  /** The account the notice is about, for opening its sign-in form. */
  did?: string
}

let pending: SignInNotice | undefined

export function setSignInNotice(notice: SignInNotice) {
  pending = notice
}

export function peekSignInNotice(): SignInNotice | undefined {
  return pending
}

export function takeSignInNotice(): SignInNotice | undefined {
  const notice = pending
  pending = undefined
  return notice
}
