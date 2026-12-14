import {useCallback, useState} from 'react'
import {useLingui} from '@lingui/react/macro'

import {useSession} from '#/state/session' // northsky
import {web} from '#/alf'
import * as Dialog from '#/components/Dialog'
import {type StatefulControl} from '#/components/dialogs/Context'
import {useGlobalDialogsControlContext} from '#/components/dialogs/Context'
import {useAccountEmailState} from '#/components/dialogs/EmailDialog/data/useAccountEmailState'
import {Manage2FA} from '#/components/dialogs/EmailDialog/screens/Manage2FA'
import {Update} from '#/components/dialogs/EmailDialog/screens/Update'
import {VerificationReminder} from '#/components/dialogs/EmailDialog/screens/VerificationReminder'
import {Verify} from '#/components/dialogs/EmailDialog/screens/Verify'
import {type Screen, ScreenID} from '#/components/dialogs/EmailDialog/types'
// northsky: OAuth sessions cannot change the email or 2FA, and may not see the email
import {isEmailUnavailable} from '#/features/oauth/account'
import {EmailNotSharedNotice} from '#/features/oauth/components/EmailNotSharedNotice'
import {PasswordRequiredNotice} from '#/features/oauth/components/PasswordRequiredNotice'

export type {Screen} from '#/components/dialogs/EmailDialog/types'
export {ScreenID as EmailDialogScreenID} from '#/components/dialogs/EmailDialog/types'

export function useEmailDialogControl() {
  return useGlobalDialogsControlContext().emailDialogControl
}

export function EmailDialog() {
  const {t: l} = useLingui()
  const emailDialogControl = useEmailDialogControl()
  const {isEmailVerified} = useAccountEmailState()
  const onClose = useCallback(() => {
    if (!isEmailVerified) {
      if (emailDialogControl.value?.id === ScreenID.Verify) {
        emailDialogControl.value.onCloseWithoutVerifying?.()
      }
    }
    emailDialogControl.clear()
  }, [isEmailVerified, emailDialogControl])

  return (
    <Dialog.Outer control={emailDialogControl.control} onClose={onClose}>
      <Dialog.Handle />
      <Dialog.ScrollableInner
        label={l`Make adjustments to email settings for your account`}
        style={web({maxWidth: 400})}>
        <Inner control={emailDialogControl} />
        <Dialog.Close />
      </Dialog.ScrollableInner>
    </Dialog.Outer>
  )
}

function Inner({control}: {control: StatefulControl<Screen>}) {
  const [screen, showScreen] = useState(() => control.value)
  const {currentAccount} = useSession() // northsky

  if (!screen) return null

  switch (screen.id) {
    case ScreenID.Update: {
      // northsky: the email is changed on the PDS, not with an OAuth session
      if (currentAccount?.isOauthSession) {
        return <PasswordRequiredNotice action="changeEmail" />
      }
      return <Update config={screen} showScreen={showScreen} />
    }
    case ScreenID.Verify: {
      // northsky: without the email permission there is nothing to verify here
      if (currentAccount && isEmailUnavailable(currentAccount)) {
        return <EmailNotSharedNotice />
      }
      return <Verify config={screen} showScreen={showScreen} />
    }
    case ScreenID.VerificationReminder: {
      if (currentAccount && isEmailUnavailable(currentAccount)) {
        return <EmailNotSharedNotice /> // northsky
      }
      return <VerificationReminder config={screen} showScreen={showScreen} />
    }
    case ScreenID.Manage2FA: {
      if (currentAccount?.isOauthSession) {
        return <PasswordRequiredNotice action="email2FA" /> // northsky
      }
      return <Manage2FA config={screen} showScreen={showScreen} />
    }
    default: {
      return null
    }
  }
}
