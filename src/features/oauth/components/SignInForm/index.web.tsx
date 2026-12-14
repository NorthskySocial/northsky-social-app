import {useEffect, useState} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {cleanError} from '#/lib/strings/errors'
import {FormContainer} from '#/screens/Login/FormContainer'
import {LoginForm, type LoginFormProps} from '#/screens/Login/LoginForm'
import {atoms as a, useBreakpoints, useGutters, useTheme} from '#/alf'
import * as Admonition from '#/components/Admonition'
import {Button, ButtonText} from '#/components/Button'
import * as TextField from '#/components/forms/TextField'
import {At_Stroke2_Corner0_Rounded as AtIcon} from '#/components/icons/At'
import {Text} from '#/components/Typography'
import {OAUTH_DEFAULT_ON_WEB} from '../../config'
import {
  peekSignInNotice,
  type SignInNotice,
  takeSignInNotice,
} from '../../notice'
import {isOAuthAvailable, startOAuthSignIn} from '../../session'
import {classifySignInError} from './errorMessage'

type Mode = 'oauth' | 'password'

function initialMode(notice: SignInNotice | undefined): Mode {
  return isOAuthAvailable() &&
    OAUTH_DEFAULT_ON_WEB &&
    notice?.kind !== 'password-required'
    ? 'oauth'
    : 'password'
}

/**
 * Web: OAuth is the default way to sign in; the password form stays one click
 * away and is what account creation, app passwords and recovery build on.
 */
export function SignInForm(props: LoginFormProps) {
  /*
   * The notice is read without side effects so a double render is harmless,
   * and cleared once the form is on screen.
   */
  const [notice] = useState(peekSignInNotice)
  useEffect(() => {
    takeSignInNotice()
  }, [])
  const [mode, setMode] = useState<Mode>(() => initialMode(notice))
  const [handle, setHandle] = useState(props.initialHandle)

  if (mode === 'password') {
    return (
      <>
        {notice ? <PasswordModeNotice notice={notice} /> : null}
        <LoginForm
          {...props}
          initialHandle={handle}
          onPressBack={
            isOAuthAvailable() ? () => setMode('oauth') : props.onPressBack
          }
        />
      </>
    )
  }

  return (
    <OAuthSignIn
      {...props}
      notice={notice}
      handle={handle}
      setHandle={setHandle}
      showPasswordForm={() => setMode('password')}
    />
  )
}

function OAuthSignIn({
  error,
  setError,
  onPressBack,
  onPressCreateAccount,
  onAttemptFailed,
  notice,
  handle,
  setHandle,
  showPasswordForm,
}: LoginFormProps & {
  notice: SignInNotice | undefined
  handle: string
  setHandle: (value: string) => void
  showPasswordForm: () => void
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const scopeRefused = useScopeRefusedText()
  const [isProcessing, setIsProcessing] = useState(false)
  const [fieldError, setFieldError] = useState('')

  const onSubmit = async () => {
    if (isProcessing) return
    if (!handle.trim()) {
      setFieldError(l`Enter your username to continue.`)
      return
    }
    setFieldError('')
    setError('')
    setIsProcessing(true)
    try {
      await startOAuthSignIn(handle)
    } catch (e) {
      setIsProcessing(false)
      onAttemptFailed()
      switch (classifySignInError(e)) {
        case 'unavailable':
          showPasswordForm()
          break
        case 'scope-refused':
          setError(scopeRefused)
          break
        case 'not-found':
          setFieldError(
            l`We couldn’t find an account with that username. Check that you’ve typed it correctly.`,
          )
          break
        case 'lookup-failed':
          setError(
            l`We couldn’t look up that username right now. Try again in a moment.`,
          )
          break
        default:
          setError(cleanError(e))
      }
    }
  }

  return (
    <FormContainer testID="oauthSignIn" titleText={<Trans>Sign in</Trans>}>
      {notice ? <NoticeBanner notice={notice} /> : null}
      <View>
        <TextField.LabelText>
          <Trans>Username</Trans>
        </TextField.LabelText>
        <TextField.Root isInvalid={!!fieldError}>
          <TextField.Icon icon={AtIcon} />
          <TextField.Input
            testID="oauthHandleInput"
            label={l`Username`}
            placeholder={null}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            autoComplete="username"
            returnKeyType="go"
            value={handle}
            onChangeText={value => {
              setHandle(value)
              if (fieldError) setFieldError('')
            }}
            onSubmitEditing={() => void onSubmit()}
            editable={!isProcessing}
            accessibilityHint={l`Enter your username. You will continue on your hosting provider’s page to sign in.`}
          />
        </TextField.Root>
        {fieldError ? (
          <Text
            style={[
              a.text_sm,
              a.leading_snug,
              a.mt_sm,
              {color: t.palette.negative_500},
            ]}>
            {fieldError}
          </Text>
        ) : null}
        <Text style={[a.text_sm, t.atoms.text_contrast_medium, a.mt_sm]}>
          <Trans>
            You’ll continue on your hosting provider’s page to sign in.
          </Trans>
        </Text>
      </View>

      {error ? (
        <Admonition.Admonition type="error">{error}</Admonition.Admonition>
      ) : null}

      <View style={[a.gap_sm, a.pt_md]}>
        <Button
          testID="oauthSignInButton"
          label={l`Continue`}
          accessibilityHint={l`Continues to your hosting provider to sign in`}
          color="primary"
          size="large"
          disabled={isProcessing}
          onPress={() => void onSubmit()}>
          <ButtonText>
            <Trans>Continue</Trans>
          </ButtonText>
        </Button>
        <Button
          testID="oauthUsePasswordButton"
          label={l`Sign in with password`}
          accessibilityHint={l`Shows the username and password form`}
          color="secondary"
          size="large"
          disabled={isProcessing}
          onPress={showPasswordForm}>
          <ButtonText>
            <Trans>Sign in with password</Trans>
          </ButtonText>
        </Button>
        <Button
          testID="oauthCreateAccountButton"
          label={l`Create account`}
          accessibilityHint={l`Starts creating a new account`}
          color="secondary"
          variant="ghost"
          size="large"
          disabled={isProcessing}
          onPress={onPressCreateAccount}>
          <ButtonText>
            <Trans>Create account</Trans>
          </ButtonText>
        </Button>
        <Button
          label={l`Back`}
          color="secondary"
          variant="ghost"
          size="large"
          disabled={isProcessing}
          onPress={onPressBack}>
          <ButtonText>
            <Trans>Back</Trans>
          </ButtonText>
        </Button>
      </View>
    </FormContainer>
  )
}

function useScopeRefusedText() {
  const {t: l} = useLingui()
  return l`Your hosting provider did not grant the permissions this app needs. You can sign in with your password instead.`
}

/** The form is shown below it, so the banner gets the form's gutter. */
function PasswordModeNotice({notice}: {notice: SignInNotice}) {
  const {gtMobile} = useBreakpoints()
  const gutter = useGutters([0, 'wide'])
  return (
    <View style={[a.pb_md, !gtMobile && gutter]}>
      <NoticeBanner notice={notice} />
    </View>
  )
}

function NoticeBanner({notice}: {notice: SignInNotice}) {
  const {t: l} = useLingui()
  const scopeRefused = useScopeRefusedText()
  switch (notice.kind) {
    case 'scope-refused':
      return (
        <Admonition.Admonition type="error">
          {scopeRefused}
        </Admonition.Admonition>
      )
    case 'denied':
      return (
        <Admonition.Admonition type="info">
          {l`Sign in was cancelled.`}
        </Admonition.Admonition>
      )
    case 'failed':
      return (
        <Admonition.Admonition type="error">
          {l`We couldn’t finish signing you in. Please try again.`}
        </Admonition.Admonition>
      )
    case 'password-required':
      return (
        <Admonition.Admonition type="info">
          {l`That action needs your password. Sign in with your password to continue.`}
        </Admonition.Admonition>
      )
  }
}
