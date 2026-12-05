export type BracketTone = 'text' | 'alert' | 'rescue'

/** Class list for the corner brackets. The colour is set explicitly so a nested frame never inherits its parent's. */
export const BRACKET_TONE: Record<BracketTone, string> = {
  text: 'brk-brackets [--brk-bracket:var(--brk-text)]',
  alert: 'brk-brackets brk-brackets--alert',
  rescue: 'brk-brackets brk-brackets--rescue',
}
