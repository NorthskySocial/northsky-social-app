import {render} from '@testing-library/react-native'

import {ProfileHeaderHandle} from '../Handle'

jest.mock('#/components/dialogs/NewskieDialog', () => ({
  NewskieDialog: () => null,
}))
jest.mock('@lingui/react', () => ({
  useLingui: () => ({_: (m: {message?: string}) => m.message}),
}))
// Each atom is tagged with its own name, so styles read as the atoms applied
jest.mock('#/alf', () => {
  const tag = new Proxy({}, {get: (_t, key) => ({atom: String(key)})})
  return {
    atoms: tag,
    useTheme: () => ({atoms: tag, palette: tag}),
    web: () => undefined,
  }
})
jest.mock('#/components/Typography', () => {
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {Text}
})

type Props = Parameters<typeof ProfileHeaderHandle>[0]

function renderHandle({
  viewer,
  blur = false,
}: {viewer?: Record<string, unknown>; blur?: boolean} = {}) {
  const profile = {
    did: 'did:plc:example',
    handle: 'example.test',
    pronouns: 'they/them',
    viewer,
  } as unknown as Props['profile']
  const moderation = {
    ui: () => ({blur}),
  } as unknown as Props['moderation']
  return render(
    <ProfileHeaderHandle profile={profile} moderation={moderation} />,
  )
}

describe('profile header pronouns', () => {
  it('render in a pill badge', () => {
    const {getByTestId} = renderHandle()
    const text = getByTestId('profileHeaderPronouns')
    expect(text).toHaveTextContent('they/them')
    // The pill is the rounded, tinted wrapper around the text
    const pill = text.parent?.parent
    expect(pill?.props.style).toEqual(
      expect.arrayContaining([
        {atom: 'rounded_full'},
        {atom: 'bg_contrast_50'},
      ]),
    )
  })

  it.each([
    ['blocked', {viewer: {blocking: 'at://block'}}],
    ['blocking the viewer', {viewer: {blockedBy: true}}],
    ['blurred by moderation', {blur: true}],
  ])('are hidden when the profile is %s', (_name, options) => {
    const {queryByTestId} = renderHandle(options)
    expect(queryByTestId('profileHeaderPronouns')).toBeNull()
  })
})
