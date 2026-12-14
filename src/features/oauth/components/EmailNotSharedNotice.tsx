import {useState} from 'react'
import {View} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {useOpenLink} from '#/lib/hooks/useOpenLink'
import {cleanError} from '#/lib/strings/errors'
import {useSession} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import * as Admonition from '#/components/Admonition'
import {Button, ButtonText} from '#/components/Button'
import {Text} from '#/components/Typography'
import {pdsAccountPageUrl} from '../account'
import {startOAuthSignIn} from '../session'

/**
 * The session was granted without the email permission, so the app cannot see
 * the address or whether it is verified. A verified email is still required
 * for some features, so this explains why they are locked and offers the two
 * routes: share the email (a new consent for the same account), or verify the
 * address on the PDS account page.
 */
export function EmailNotSharedNotice() {
  const {t: l} = useLingui()
  const t = useTheme()
  const openLink = useOpenLink()
  const {currentAccount} = useSession()
  const [error, setError] = useState('')
  const accountPage = currentAccount
    ? pdsAccountPageUrl(currentAccount)
    : undefined
  const host = accountPage?.host ?? ''

  const shareEmail = async () => {
    if (!currentAccount) return
    setError('')
    try {
      await startOAuthSignIn(currentAccount.did, {prompt: 'consent'})
    } catch (e) {
      setError(cleanError(e))
    }
  }

  return (
    <View testID="emailNotSharedNotice" style={[a.gap_md]}>
      <Text style={[a.text_xl, a.font_semi_bold, a.leading_snug]}>
        {l`Northsky cannot see your email`}
      </Text>
      <Text style={[a.text_md, a.leading_snug, t.atoms.text_contrast_medium]}>
        {l`This feature needs a verified email, and this sign-in did not share your email with the app. Sign in again and share it, or verify it on your hosting provider’s account page.`}
      </Text>
      {error ? (
        <Admonition.Admonition type="error">{error}</Admonition.Admonition>
      ) : null}
      <View style={[a.gap_sm, a.pt_sm]}>
        <Button
          testID="shareEmailButton"
          label={l`Sign in again and share email`}
          color="primary"
          size="large"
          onPress={() => void shareEmail()}>
          <ButtonText>{l`Sign in again and share email`}</ButtonText>
        </Button>
        {accountPage ? (
          <>
            <Button
              testID="openAccountPageButton"
              label={l`Open account page on ${host}`}
              color="secondary"
              size="large"
              onPress={() => openLink(accountPage.href)}>
              <ButtonText>{l`Open account page on ${host}`}</ButtonText>
            </Button>
            <Text
              style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_medium]}>
              {l`The app can only see that your email is verified after you share it.`}
            </Text>
          </>
        ) : null}
      </View>
    </View>
  )
}
