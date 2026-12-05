export type TextTone = 'text' | 'text-2' | 'text-3' | 'alert' | 'rescue'

export const TEXT_TONE: Record<TextTone, string> = {
  text: 'text-text',
  'text-2': 'text-text-2',
  'text-3': 'text-text-3',
  alert: 'text-alert',
  rescue: 'text-rescue',
}
