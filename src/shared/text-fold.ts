/**
 * Text as it is compared when what was typed should find what was stored
 * whatever its accents and capitals: "cafe" finds "Café", as the search
 * palette's full-text index does for events.
 */

/** Strip Unicode combining marks after decomposition. */
export function foldAccents(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
}

/**
 * The words of `text` for matching: no accents, lower case, and anything that
 * is neither a letter nor a digit turned into a single space, so "(Room 3)"
 * and "12 Park Lane, Q1" are found by the words in them.
 */
export function foldForMatch(text: string): string {
  return foldAccents(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}
