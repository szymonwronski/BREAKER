import { useState, type ReactNode } from 'react'
import {
  Brackets,
  Card,
  Countdown,
  cx,
  HospitalDualRing,
  ICON_NAMES,
  Kbd,
  ModalShell,
  Panel,
  PixelIcon,
  Runway,
  Shape,
  SHAPE_KINDS,
  SHAPE_STATES,
  StatusBadge,
  Switch,
  Tag,
  type RunwayProps,
  type ShapeKind,
  type ShapeState,
} from '../index.ts'

// Dev-only gallery of every primitive in every state. The first 1200×820 block mirrors
// design/system-states-and-shapes.html so the two can be compared side by side.

const KIND_LABEL: Record<ShapeKind, string> = { hex: 'GPZ', diamond: 'pompownia', square: 'szpital, POZ', tri: 'LTE', oct: 'schron' }

const STATE_COPY: Record<ShapeState, { title: string; note: string; tone: string }> = {
  nominal: { title: 'W normie', note: 'kontur, szary, wyciszony', tone: 'text-text-3' },
  buffer: { title: 'Na zapasie', note: 'kontur + dither 50%, pomarańcz, odliczanie', tone: 'text-alert' },
  down: { title: 'Awaria', note: 'pełne wypełnienie, pomarańcz', tone: 'text-alert' },
  rescued: { title: 'Uratowany · podgląd', note: 'kontur + rdzeń, cyjan, linia przerywana', tone: 'text-rescue' },
  conflict: { title: 'Konflikt raportów', note: 'ukośne paski, biel, dwa stany naraz', tone: 'text-text' },
}

const RUNWAYS: Array<{ left: string; right: string; bar: RunwayProps }> = [
  { left: 'T+18m', right: 'pompownia', bar: { minutes: 18 } },
  { left: 'T+65m', right: 'szpital', bar: { minutes: 65 } },
  { left: 'T+82m', right: 'zanik GSM', bar: { minutes: 82 } },
  { left: 'ETA 14m · limit 47m', right: 'zapas +33m', bar: { minutes: 47, marginFrom: 14, variant: 'rescue' } },
]

const SWATCHES = [
  ['bg-canvas', '#0b0b0a', 'tło'],
  ['bg-panel', '#141413', 'panel'],
  ['bg-card', '#1b1b19', 'karta'],
  ['bg-text', '#ecebe4', 'tekst'],
  ['bg-text-2', '#b0afa6', 'tekst 2'],
  ['bg-text-3', '#85847b', 'meta'],
  ['bg-alert', '#ff6b2c', 'zagrożenie'],
  ['bg-rescue', '#5fd4f4', 'ratunek'],
  ['bg-water', '#3552e8', 'tylko Wisła'],
] as const

function Legend({ art, title, note }: { art: ReactNode; title: string; note: string }) {
  return (
    <div className="flex items-center gap-3.5">
      {art}
      <div className="flex flex-col gap-0.5">
        <span className="text-[13px] font-medium leading-4">{title}</span>
        <span className="brk-mono text-[12px] leading-4 text-text-2">{note}</span>
      </div>
    </div>
  )
}

/** 88 px map-art frame with a shape in the middle. */
function Art({ children, shape }: { children: ReactNode; shape: ReactNode }) {
  return (
    <span className="relative block size-22 flex-none">
      <svg aria-hidden="true" width={88} height={88} viewBox="0 0 88 88" className="block">
        {children}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center">{shape}</span>
    </span>
  )
}

function Sheet() {
  return (
    <div className="box-border flex h-205 w-300 flex-col gap-9 p-12">
      <div className="flex items-baseline justify-between">
        <h1 className="m-0 text-[28px] font-medium leading-8">Stany i kształty</h1>
        <span className="brk-mono text-[12px] leading-[normal] text-text-3">[ kształt = typ obiektu · wzór = stan · kolor tylko wzmacnia ]</span>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-14">
        <div className="grid grid-cols-[240px_repeat(5,minmax(0,1fr))] items-end gap-x-2">
          <span />
          {SHAPE_KINDS.map((kind) => (
            <span key={kind} className="brk-mono text-center text-[12px] leading-4 text-text-3">
              {KIND_LABEL[kind]}
            </span>
          ))}
          {SHAPE_STATES.map((state) => (
            <div key={state} className="contents">
              <div className="flex h-18.25 flex-col justify-center gap-1 border-t border-line">
                <span className={cx('text-[15px] font-medium leading-4.5', STATE_COPY[state].tone)}>{STATE_COPY[state].title}</span>
                <span className="brk-mono text-[12px] leading-4 text-text-2">{STATE_COPY[state].note}</span>
              </div>
              {SHAPE_KINDS.map((kind) => (
                <span key={kind} className="flex h-18.25 items-center justify-center border-t border-line">
                  <Shape kind={kind} state={state} className="size-11" label={`${KIND_LABEL[kind]}: ${STATE_COPY[state].title}`} />
                </span>
              ))}
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-3.5">
            <h2 className="m-0 text-[15px] font-medium leading-4.5">Sygnatura: czas jako piksele</h2>
            <p className="m-0 text-[13px] leading-4.5 text-text-2">
              Jedna komórka to 10 minut na wspólnej osi 4 h. Ta sama skala w kolejce, na osi czasu, w telefonie i na slajdach.
            </p>
            {RUNWAYS.map(({ left, right, bar }) => (
              <div key={left} className="flex flex-col gap-1.5">
                <div className="brk-mono flex justify-between text-[12px] leading-4">
                  <span className={bar.variant === 'rescue' ? 'text-rescue' : 'text-alert'}>{left}</span>
                  <span className="text-text-3">{right}</span>
                </div>
                <Runway {...bar} label={`${left}: ${right}`} className="h-2" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2.5">
            <div className="flex items-baseline gap-3">
              <Countdown minutes={47} size={36} />
              <span className="brk-mono text-[12px] leading-[normal] text-text-3">Doto 900 · tylko odliczania i wielkie liczby</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="text-[20px] font-medium leading-6">Szpital Praski</span>
              <span className="brk-mono text-[12px] leading-[normal] text-text-3">Geist 400 / 500 · interfejs</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="brk-mono text-[14px] leading-4.5 text-text-2">[ 28 B · 0.35 ms ]</span>
              <span className="brk-mono text-[12px] leading-[normal] text-text-3">Geist Mono · liczby, meta, nawiasy</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-14 border-t border-line pt-7">
        <div className="grid grid-cols-4 gap-6">
          <Legend
            art={
              <HospitalDualRing innerMinutes={240} outerMinutes={65} label="Pierścienie szpitala">
                <Shape kind="square" state="buffer" />
              </HospitalDualRing>
            }
            title="Pierścienie szpitala"
            note="wewn. prąd 240m · zewn. woda 65m"
          />
          <Legend
            art={
              <Art shape={<Shape kind="diamond" state="rescued" />}>
                <use href="#brk-target-brackets" x={12} y={12} width={64} height={64} className="text-rescue" />
              </Art>
            }
            title="Punkt odcięcia"
            note="cel agregatu z solvera"
          />
          <Legend
            art={
              <Art shape={null}>
                <path d="M6 44L36 44" className="fill-none stroke-alert stroke-2 opacity-60" strokeDasharray="3 3" />
                <path d="M52 44L82 44" className="fill-none stroke-text-3 stroke-1" strokeDasharray="2 4" />
                <path d="M39 36L39 52M49 36L49 52" className="fill-none stroke-rescue stroke-3" strokeLinecap="square" />
              </Art>
            }
            title="Przecięta zależność"
            note="BREAK: kaskada stoi"
          />
          <Legend
            art={
              <Art shape={<Shape kind="diamond" state="conflict" />}>
                <path
                  d="M72 42h3v3h-3zM68 58h3v3h-3zM58 68h3v3h-3zM42 72h3v3h-3zM28 68h3v3h-3zM17 58h3v3h-3zM12 43h3v3h-3zM17 27h3v3h-3zM27 17h3v3h-3zM42 12h3v3h-3zM58 17h3v3h-3zM68 27h3v3h-3z"
                  className="pixelated fill-text"
                />
              </Art>
            }
            title="Halo konfliktu"
            note="dwa raporty offline"
          />
        </div>
        <div className="grid grid-cols-5 gap-x-2 gap-y-3">
          {SWATCHES.map(([bg, hex, name]) => (
            <div key={hex} className="flex flex-col gap-1.5">
              <span className={cx('block h-8.5 border border-line-2', bg)} />
              <span className="brk-mono text-[11px] leading-3.5 text-text-2">{hex}</span>
              <span className="text-[12px] leading-3.5 text-text-3">{name}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-line pt-6">
      <h2 className="brk-tag m-0 text-[13px] font-medium leading-4.5 text-text-2">{title}</h2>
      <div className="flex flex-wrap items-center gap-6">{children}</div>
    </section>
  )
}

export default function LabPage() {
  const [modalOpen, setModalOpen] = useState(false)

  return (
    <main data-testid="route-lab" data-component="LabPage" data-state={modalOpen ? 'modal' : 'default'} className="bg-canvas text-text">
      <Sheet />
      <div className="flex w-300 flex-col gap-8 px-12 pb-16">
        <Section title="Switch">
          <div className="w-100">
            <Switch variant="alert" icon="bolt" meta="[ GPZ PRAGA ]" component="SimulateNodeFailureButton">
              Symuluj awarię węzła
            </Switch>
          </div>
          <div className="w-100">
            <Switch variant="neutral" icon="check" meta="[ 28 B ]" component="ResolveConflictButton">
              Zatwierdź wybrany stan
            </Switch>
          </div>
          <div className="w-100">
            <Switch variant="commit" icon="arrow" meta="[ 56 B ]" component="DispatchButton">
              Zadysponuj zasoby
            </Switch>
          </div>
          <div className="w-100">
            <Switch variant="commit" size="lg" icon="check" component="ConfirmHookupButton">
              Potwierdź podpięcie · 28 B
            </Switch>
          </div>
          <div className="w-100">
            <Switch variant="alert" icon="bolt" disabled>
              Symuluj interwencję
            </Switch>
          </div>
        </Section>

        <Section title="Brackets · Tag · Kbd">
          {(['text', 'alert', 'rescue'] as const).map((tone) => (
            <Brackets key={tone} tone={tone} className="px-4 py-2">
              <Tag tone={tone}>{tone}</Tag>
            </Brackets>
          ))}
          <Tag tone="text-3">[ T0 18:00 ]</Tag>
          <Tag tone="text" outline className="text-[12px]">
            [ OR ]
          </Tag>
          {['1', '2', '3', '4', '⇧R'].map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </Section>

        <Section title="Countdown · StatusBadge">
          <Countdown minutes={18} size={32} />
          <Countdown minutes={65} size={22} />
          <Countdown minutes={113} size={14} />
          <Countdown minutes={14} tone="rescue" />
          <Countdown minutes={0} />
          <Countdown minutes={null} tone="rescue" />
          <StatusBadge state="nominal">W normie</StatusBadge>
          <StatusBadge state="buffer">Zapas · woda</StatusBadge>
          <StatusBadge state="down">Awaria 0m</StatusBadge>
          <StatusBadge state="rescued">Uratowany</StatusBadge>
          <StatusBadge state="conflict">Konflikt</StatusBadge>
        </Section>

        <Section title="Runway">
          {[
            { name: 'null', bar: { minutes: null } },
            { name: '240', bar: { minutes: 240 } },
            { name: 'blackout 82', bar: { minutes: 0, blackoutFrom: 82 } },
            { name: 'eta 19 / 82', bar: { minutes: 82, marginFrom: 19, variant: 'rescue' } },
          ].map(({ name, bar }) => (
            <div key={name} className="flex w-60 flex-col gap-1.5">
              <Tag>{name}</Tag>
              <Runway {...(bar as RunwayProps)} label={name} />
            </div>
          ))}
        </Section>

        <Section title="HospitalDualRing · Shape 22">
          <HospitalDualRing innerMinutes={240} outerMinutes={47} label="Szpital Praski: woda 47 minut">
            <Shape kind="square" state="buffer" />
          </HospitalDualRing>
          <HospitalDualRing innerMinutes={240} outerMinutes={240} variant="rescue" label="Szpital Praski: uratowany">
            <Shape kind="square" state="rescued" />
          </HospitalDualRing>
          <HospitalDualRing innerMinutes={150} outerMinutes={0} label="Szpital Praski: podgląd T+90m">
            <Shape kind="square" state="down" />
          </HospitalDualRing>
          {SHAPE_STATES.map((state) => (
            <Shape key={state} kind="square" state={state} size={22} />
          ))}
        </Section>

        <Section title="PixelIcon">
          {ICON_NAMES.map((name) => (
            <span key={name} className="flex flex-col items-center gap-1.5">
              <PixelIcon name={name} size={16} />
              <Tag tone="text-3">{name}</Tag>
            </span>
          ))}
        </Section>

        <Section title="Panel · Card · ModalShell">
          <Panel className="w-60 p-5">
            <Tag>Panel</Tag>
          </Panel>
          <Card className="w-60 p-5">
            <Tag>Card</Tag>
          </Card>
          <Card brackets="text" component="NodeInspector" state="selected" className="w-60 p-5">
            <Tag>Card · brackets</Tag>
          </Card>
          <div className="w-100">
            <Switch variant="neutral" icon="qr" onClick={() => setModalOpen(true)}>
              Otwórz modal
            </Switch>
          </div>
        </Section>
      </div>

      {modalOpen && (
        <ModalShell title="Odbiór offline // QR · radio" meta="[ BEZ SIECI · 0 CHMURY ]" width={600} onClose={() => setModalOpen(false)} bodyClassName="p-7">
          <Tag>ModalShell</Tag>
        </ModalShell>
      )}
    </main>
  )
}
