export interface TopologyImportModalProps {
  /** Defaults to `setActiveDrawer('NONE')`. */
  onClose?: () => void
}

/** IMPORT JSON. Mounted by HQPage while `activeDrawer === 'TOPOLOGY_IMPORT'`. */
export function TopologyImportModal(_props: TopologyImportModalProps) {
  return <div data-component="TopologyImportModal" data-state="stub" />
}
