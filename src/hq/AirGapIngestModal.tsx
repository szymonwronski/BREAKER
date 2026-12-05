export interface AirGapIngestModalProps {
  /** Defaults to `setActiveDrawer('NONE')`. */
  onClose?: () => void
}

/** HQ · 4: ODBIERZ QR / RADIO. Mounted by HQPage while `activeDrawer === 'AIRGAP_IN'`. */
export function AirGapIngestModal(_props: AirGapIngestModalProps) {
  return <div data-component="AirGapIngestModal" data-state="stub" />
}
