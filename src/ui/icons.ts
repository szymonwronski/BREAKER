/** The 8×8 `brk-icon-*` pixel icons (design/README.md §6). */
export const ICON_NAMES = [
  'play',
  'bolt',
  'gen',
  'fuel',
  'drop',
  'wrench',
  'qr',
  'lock',
  'close',
  'check',
  'chev',
  'radio',
  'clock',
  'queue',
  'tower',
  'arrow',
  'back',
  'up',
  'reset',
] as const

export type PixelIconName = (typeof ICON_NAMES)[number]
