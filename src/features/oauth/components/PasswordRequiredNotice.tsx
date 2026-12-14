import {View} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {useOpenLink} from '#/lib/hooks/useOpenLink'
import {useSession, useSessionApi} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import {useDialogContext} from '#/components/Dialog'
import * as Prompt from '#/components/Prompt'
import {Text} from '#/components/Typography'
import {pdsAccountPageUrl} from '../account'
import {setSignInNotice} from '../notice'

export type PasswordRequiredAction =
  | 'changeEmail'
  | 'email2FA'
  | 'changePassword'
  | 'appPasswords'
  | 'deleteAccount'
  | 'reactivateAccount'

function useCopy(action: PasswordRequiredAction): {
  title: string
  body: string
} {
  const {t: l} = useLingui()
  switch (action) {
    case 'changeEmail':
      return {
        title: l`Change your email on your account page`,
        body: l`You’re signed in without your password, so the email address can only be changed on your hosting provider’s account page, or after signing in with your password.`,
      }
    case 'email2FA':
      return {
        title: l`Set up email 2FA on your account page`,
        body: l`You’re signed in without your password, so email two-factor authentication can only be changed on your hosting provider’s account page, or after signing in with your password.`,
      }
    case 'changePassword':
      return {
        title: l`Change your password on your account page`,
        body: l`You’re signed in without sharing your email, so the app cannot send the code that changing your password needs. You can change it on your hosting provider’s account page, or after signing in with your password.`,
      }
    case 'appPasswords':
      return {
        title: l`Manage app passwords on your account page`,
        body: l`You’re signed in without your password, so app passwords can only be managed on your hosting provider’s account page, or after signing in with your password.`,
      }
    case 'deleteAccount':
      return {
        title: l`Delete your account on your account page`,
        body: l`You’re signed in without your password, so your account can only be deleted on your hosting provider’s account page, or after signing in with your password.`,
      }
    case 'reactivateAccount':
      return {
        title: l`Reactivate your account on your account page`,
        body: l`You’re signed in without your password, so your account can only be reactivated on your hosting provider’s account page, or after signing in with your password.`,
      }
  }
}

/**
 * An OAuth session does not have the permission for this action. Offers the
 * two ways forward: the PDS account page, or signing in with the password.
 */
export function PasswordRequiredNotice({
  action,
  inPrompt = false,
}: {
  action: PasswordRequiredAction
  /** Inside a `Prompt.Outer`, which labels the dialog by its title and body. */
  inPrompt?: boolean
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const openLink = useOpenLink()
  const {currentAccount} = useSession()
  const {logoutCurrentAccount} = useSessionApi()
  const dialog = useDialogContext()
  const {title, body} = useCopy(action)
  const accountPage = currentAccount
    ? pdsAccountPageUrl(currentAccount)
    : undefined
  const host = accountPage?.host ?? ''

  const signInWithPassword = () => {
    const run = () => {
      setSignInNotice({kind: 'password-required', did: currentAccount?.did})
      logoutCurrentAccount('Settings')
    }
    // Close first so the sign-out does not tear down a dialog mid-animation.
    if (dialog.isWithinDialog) {
      dialog.close(run)
    } else {
      run()
    }
  }

  return (
    <View testID="passwordRequiredNotice" style={[a.gap_md]}>
      {inPrompt ? (
        <>
          <Prompt.TitleText style={[a.text_xl]}>{title}</Prompt.TitleText>
          <Prompt.DescriptionText
            style={[t.atoms.text_contrast_medium, a.pb_0]}>
            {body}
          </Prompt.DescriptionText>
        </>
      ) : (
        <>
          <Text style={[a.text_xl, a.font_semi_bold, a.leading_snug]}>
            {title}
          </Text>
          <Text
            style={[a.text_md, a.leading_snug, t.atoms.text_contrast_medium]}>
            {body}
          </Text>
        </>
      )}
      <View style={[a.gap_sm, a.pt_sm]}>
        {accountPage ? (
          <Button
            testID="openAccountPageButton"
            label={l`Open account page on ${host}`}
            color="primary"
            size="large"
            onPress={() => openLink(accountPage.href)}>
            <ButtonText>{l`Open account page on ${host}`}</ButtonText>
          </Button>
        ) : null}
        <Button
          testID="signInWithPasswordButton"
          label={l`Sign in with password`}
          color="secondary"
          size="large"
          onPress={signInWithPassword}>
          <ButtonText>{l`Sign in with password`}</ButtonText>
        </Button>
      </View>
    </View>
  )
}
