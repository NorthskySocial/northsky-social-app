/** Percent-decoding of scope entry parameters; malformed input is kept as is. */
export function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
