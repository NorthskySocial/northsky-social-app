import {AppLink} from '@bsky.app/expo-bluesky-swiss-army'
import {act, renderHook} from '@testing-library/react-native'

import {useOpenLink} from '#/lib/hooks/useOpenLink'
import {BRAND} from '#/brand'

/*
 * northsky: links to the brand host stay in the app, like bsky.app links do,
 * rather than being handed off to another installed app.
 */

jest.mock('@bsky.app/expo-bluesky-swiss-army', () => ({
  AppLink: {tryOpen: jest.fn()},
}))
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn(() => Promise.resolve({type: 'cancel'})),
  WebBrowserPresentationStyle: {FULL_SCREEN: 'fullScreen'},
  WebBrowserResultType: {CANCEL: 'cancel'},
}))
jest.mock('#/state/preferences/in-app-browser', () => ({
  useInAppBrowser: () => true,
}))
jest.mock('#/analytics', () => ({useAnalytics: () => ({metric: jest.fn()})}))
jest.mock('#/alf', () => ({
  useTheme: () => ({
    atoms: {bg: {backgroundColor: '#fff'}},
    palette: {primary_500: '#00f'},
  }),
}))
jest.mock('#/components/Dialog', () => ({
  useDialogContext: () => ({isWithinDialog: false, close: jest.fn()}),
}))
jest.mock('#/components/dialogs/Context', () => ({
  useGlobalDialogsControlContext: () => ({
    inAppBrowserConsentControl: {open: jest.fn()},
  }),
}))
jest.mock('#/logger', () => ({logger: {error: jest.fn()}}))
jest.mock('#/env', () => ({IS_NATIVE: true}))

async function openLink(url: string) {
  const {result} = renderHook(() => useOpenLink({preferNativeApp: true}))
  await act(async () => {
    result.current(url)
    await Promise.resolve()
  })
}

beforeEach(() => {
  jest.mocked(AppLink.tryOpen).mockReset().mockResolvedValue(false)
})

it('does not attempt an app handoff for the brand host', async () => {
  await openLink(`${BRAND.baseUrl}/profile/example.test`)
  expect(AppLink.tryOpen).not.toHaveBeenCalled()
})

it('still attempts an app handoff for other hosts', async () => {
  await openLink('https://grain.social/profile/example.test')
  expect(AppLink.tryOpen).toHaveBeenCalledTimes(1)
})
