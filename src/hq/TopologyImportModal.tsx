import { useCallback, useRef, useState, type DragEvent } from 'react'
import { WARSAW_MCZK_INSTANCE, type AdministrativeInstance } from '../../contracts/index.ts'
import { useBreakerSync, type TopologyParseResult } from '../sync/useBreakerSync.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { ModalShell, PixelIcon, Switch, Tag, cx } from '../ui/index.ts'
import { KLODZKO_PCZK_PRESET } from './klodzkoPreset.ts'

export interface TopologyImportModalProps {
  /** Defaults to `setActiveDrawer('NONE')`. */
  onClose?: () => void
}

type Loaded = { readonly fileName: string; readonly rawJson: string; readonly parsed: TopologyParseResult }

/** 1 węzeł, 2 węzły, 5 węzłów. */
function nodeNoun(count: number): string {
  if (count === 1) return 'węzeł'
  const last = count % 10
  return last >= 2 && last <= 4 && (count < 10 || count > 20) ? 'węzły' : 'węzłów'
}

function downloadJsonOffline(filename: string, instance: AdministrativeInstance): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return
  const blob = new Blob([JSON.stringify(instance, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/** IMPORT JSON. Mounted by HQPage while `activeDrawer === 'TOPOLOGY_IMPORT'`. */
export function TopologyImportModal({ onClose }: TopologyImportModalProps) {
  const { instance, actions } = useBreakerSync()
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)
  const close = useCallback(() => (onClose ? onClose() : setActiveDrawer('NONE')), [onClose, setActiveDrawer])

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [dragging, setDragging] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const loadRaw = (fileName: string, rawJson: string) => {
    setApplyError(null)
    setLoaded({ fileName, rawJson, parsed: actions.validateTopologyJson(rawJson) })
  }

  const load = async (file: File) => {
    const rawJson = await file.text()
    loadRaw(file.name, rawJson)
  }

  const loadPreset = (fileName: string, preset: AdministrativeInstance) => {
    loadRaw(fileName, JSON.stringify(preset, null, 2))
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file) void load(file)
  }

  const apply = async () => {
    if (!loaded?.parsed.ok || busy) return
    setBusy(true)
    try {
      const result = await actions.importTopologyJson(loaded.rawJson)
      if (result.ok) close()
      else setApplyError(result.errors[0] ?? 'Nie udało się zastosować topologii.')
    } finally {
      setBusy(false)
    }
  }

  const valid = loaded?.parsed.ok === true
  const state = loaded === null ? 'empty' : valid ? 'validated' : 'invalid'
  const nodeCount = loaded?.parsed.ok ? loaded.parsed.instance.nodes.length : 0
  const errors = loaded?.parsed.ok === false ? loaded.parsed.errors : applyError ? [applyError] : []

  return (
    <ModalShell
      title="Import topologii JSON / GIS"
      onClose={close}
      width={620}
      divider={false}
      component="TopologyImportModal"
      state={state}
      bodyClassName="flex flex-col gap-4 px-7 pt-2 pb-7"
    >
      <div
        data-component="TopologyDropzone"
        data-state={dragging ? 'dragging' : loaded ? 'file-loaded' : 'empty'}
        onDragOver={(event) => (event.preventDefault(), setDragging(true))}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cx(
          'box-border flex h-38 flex-col items-center justify-center gap-3 border border-dashed bg-canvas',
          dragging ? 'border-text' : 'border-text-3',
        )}
      >
        <PixelIcon name="up" size={16} />
        <Tag className="text-xs leading-4">Upuść plik .json / CIM</Tag>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            data-component="PickFileButton"
            data-state="default"
            onClick={() => fileInput.current?.click()}
            className="brk-mono h-8 cursor-pointer border border-line-2 bg-transparent px-3 text-xs text-text hover:border-text"
          >
            [ WYBIERZ PLIK ]
          </button>
          <button
            type="button"
            data-component="DownloadSampleJsonButton"
            data-state="default"
            onClick={() => downloadJsonOffline(`${instance.instanceId}-topologia.json`, instance)}
            className="brk-mono h-8 cursor-pointer border border-line bg-transparent px-3 text-xs text-text-2 hover:border-text hover:text-text"
          >
            [ POBIERZ PRZYKŁADOWY JSON ]
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="topology-file-input"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void load(file)
            event.target.value = ''
          }}
        />
      </div>

      <div data-component="OfflinePresets" className="flex flex-col gap-2 border border-line bg-canvas p-3">
        <Tag tone="text-3">Gotowe presety offline (0 chmury)</Tag>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-component="LoadKlodzkoPresetButton"
            data-state="default"
            onClick={() => loadPreset('pczk-klodzko-powodz.json', KLODZKO_PCZK_PRESET)}
            className="brk-mono h-8 cursor-pointer border border-line-2 bg-panel px-2.5 text-[11px] text-text hover:border-rescue hover:text-rescue"
          >
            [ ZAŁADUJ: PCZK KŁODZKO (8 WĘZŁÓW · POWÓDŹ) ]
          </button>
          <button
            type="button"
            data-component="LoadWarsawPresetButton"
            data-state="default"
            onClick={() => loadPreset('mczk-warszawa.json', WARSAW_MCZK_INSTANCE)}
            className="brk-mono h-8 cursor-pointer border border-line bg-transparent px-2.5 text-[11px] text-text-2 hover:border-text hover:text-text"
          >
            [ PRZYWRÓĆ: MCZK WARSZAWA ]
          </button>
        </div>
      </div>

      {loaded && (
        <div className="flex items-center justify-between gap-3 border border-line px-3 py-2.5">
          <span className="brk-mono text-xs text-text">{loaded.fileName}</span>
          {loaded.parsed.ok && <span className="brk-mono text-[11px] text-text-3">{loaded.parsed.instance.level}</span>}
        </div>
      )}

      {loaded && (
        <div
          data-component="SchemaValidation"
          data-state={valid && errors.length === 0 ? 'valid' : 'invalid'}
          role="status"
          className={cx(
            'brk-tag flex items-start gap-2.5 border px-3.5 py-3 text-xs leading-4 font-medium',
            valid && errors.length === 0 ? 'border-rescue bg-rescue-tint text-rescue' : 'border-alert bg-alert-tint text-alert',
          )}
        >
          <span className="pt-0.5">
            <PixelIcon name={valid && errors.length === 0 ? 'check' : 'close'} size={12} />
          </span>
          {valid && errors.length === 0 ? (
            <span>
              Zweryfikowano: {nodeCount} {nodeNoun(nodeCount)} · 0 chmury
            </span>
          ) : (
            <span className="flex flex-col gap-1">
              {errors.slice(0, 3).map((error) => (
                <span key={error}>{error}</span>
              ))}
              {errors.length > 3 && <span>+{errors.length - 3} kolejnych błędów</span>}
            </span>
          )}
        </div>
      )}

      {valid && <Tag tone="text-3">[ RESET DZIENNIKA ]</Tag>}

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4">
        <button
          type="button"
          data-component="ModalCancel"
          data-state="default"
          onClick={close}
          className="brk-tag h-12 cursor-pointer border border-line-2 bg-transparent px-4 text-xs text-text-2"
        >
          Anuluj
        </button>
        <Switch
          variant="commit"
          icon="check"
          meta={valid ? `[ ${nodeCount} ${nodeNoun(nodeCount).toUpperCase()} ]` : undefined}
          component="ApplyTopologyButton"
          disabled={!valid || busy}
          onClick={apply}
        >
          Zastosuj topologię
        </Switch>
      </div>
    </ModalShell>
  )
}
