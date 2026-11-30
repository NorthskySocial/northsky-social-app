/**
 * northsky: global stubs for native-only modules that Northsky customizations
 * pull into upstream components.
 *
 * Northsky's Button press feedback (`#/brand/motion`) and the toast stack
 * (`sonner-native`) both import Reanimated, whose native initializers throw
 * under Jest. Bluemoji's inline renderer gates adult emoji on age assurance,
 * which imports the whole session tree. Upstream's Button and RichText import
 * none of these, so upstream tests that render them unmocked only fail in this
 * fork. Stubbing them here keeps those upstream tests unedited.
 *
 * A test that needs the real module can still `jest.unmock` it, and a local
 * `jest.mock` of the same module takes precedence.
 */
jest.mock('#/brand/motion', () => {
  const {createElement, forwardRef} = require('react')
  const {Pressable} = require('react-native')
  return {
    SQUISH_SPRING: {duration: 300, dampingRatio: 0.6},
    BOING: {
      durationMs: 450,
      stops: [
        {at: 0, scaleX: 1, scaleY: 1},
        {at: 0.35, scaleX: 1.15, scaleY: 0.85},
        {at: 0.7, scaleX: 0.95, scaleY: 1.05},
        {at: 1, scaleX: 1, scaleY: 1},
      ],
    },
    // The same Pressable, without the spring animation
    SquishyPressable: forwardRef(function SquishyPressable(
      {squish: _squish, ...props},
      ref,
    ) {
      return createElement(Pressable, {...props, ref})
    }),
  }
})

jest.mock('sonner-native', () => {
  const toast = Object.assign(jest.fn(), {
    custom: jest.fn(),
    dismiss: jest.fn(),
    success: jest.fn(),
    error: jest.fn(),
    promise: jest.fn(),
  })
  return {toast, Toaster: () => null}
})

// Bluemoji facets render nothing, as they would before the emoji loads
jest.mock('#/features/bluemoji/BluemojiInline', () => ({
  BluemojiInline: () => null,
}))
