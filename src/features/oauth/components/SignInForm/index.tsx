import {LoginForm, type LoginFormProps} from '#/screens/Login/LoginForm'

/** Native: password sign-in only, the upstream form unchanged. */
export function SignInForm(props: LoginFormProps) {
  return <LoginForm {...props} />
}
