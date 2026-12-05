import type { InfrastructureNode } from '../../contracts/index.ts'

/**
 * Canonical short display names aligned across WarsawMap, CriticalQueue, NodeInspector, and /field.
 * Keeps `contracts/sampleData.ts` untouched while ensuring facilities like Hala OSiR Targówek and
 * Szpital Kopernika use identical names everywhere.
 */
const DISPLAY_NAME_OVERRIDES: Readonly<Record<string, string>> = {
  'schron-osir-targowek': 'Hala OSiR Targówek',
  'szpital-kopernika': 'Szpital Kopernika',
}

export function facilityDisplayName(node: Pick<InfrastructureNode, 'id' | 'shortLabel'>): string {
  return DISPLAY_NAME_OVERRIDES[node.id] ?? node.shortLabel
}
