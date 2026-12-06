# BREAKER — The 3-Minute Live Demo Click Path (`docs/DEMO.md`)

> **SCOPE LAW:** This 3-minute live click path (embedded inside our 5-minute BHL finalist slot: `0:45` hook + **`3:00` live demo** + `1:15` architecture & Q&A prep) **IS OUR ENTIRE PRODUCT SCOPE**. Every task in `docs/TASKS.md` exists to make every click below fast, unmistakable from row 20, and 100% crash-proof with Wi-Fi turned OFF.

---

## Pre-Stage Setup (T-2 Minutes Before Walking On Stage)
0. **Pre-load the phone over HTTPS (secure context for the service worker):** on the laptop run `bun run build && bun run preview` (self-signed HTTPS on all interfaces). On the phone open `https://<laptop-LAN-IP>:4173/field`, accept the one-time certificate warning, let the page load fully, **then** switch the phone to Airplane Mode.
1. **Laptop Screen (Projector, 1920×1080):**
   * Left 75% window: `/hq` (`MCZK Warszawa — Strefa Praga-Północ`, nominal green/quiet state, `22/22` nodes UP).
   * Right 25% docked narrow mobile viewport (or second window) + **Physical Smartphone in Airplane Mode** held by Presenter #2 on `/field` (`Brygada #102 — MPWiK`).
2. **Turn Wi-Fi OFF visibly on the laptop** (or show DevTools Network tab `Offline` + top bar badge **`● OFFLINE · 0 CLOUD REQ`**).
3. Press **`F5` (Hard Refresh)** on `/hq` right in front of the judges → app reloads in `<150 ms` from Service Worker + IndexedDB.

---

## Verbal Stage Hook (0:45 Intro Before Touching the Mouse — Disarms Skeptics Immediately)

> *"Every city and county in Poland has a statutory Plan Zarządzania Kryzysowego built around a **Siatka Bezpieczeństwa**—a static PDF matrix of 'who is in charge and whom to call,' where power, water, and telecoms sit in separate rows. As **NIK audits on 'water blackouts' and the September 2024 Kłodzko floods** proved, there is **no live engine calculating cross-sector countdowns** when multiple nodes fail, aged batteries die in 0 minutes instead of catalog specs, and private power, water, telco, and hospital silos lose connectivity. Status maps show the past; paper binders list phone numbers; **BREAKER computes the next 4 hours of survival live and offline.**"*

---

## Minute 0:00 – 0:55 · Act I: Cross-Silo Domino & Comms Horizon

* **Click 1 (`0:05`) — Trigger First Domino Offline:**
  * On `/field` (Crew `#101 — Energetyka`, offline mode ON), tap **`GPZ Praga-Północ`** → tap giant red **`[AWARIA · 0m]`** + resource chip **`[🔧 Ekipa Naprawcza]`**.
  * **Visible Feedback:** Mobile banner flashes `QUEUED LOCALLY · 28 BYTES (10.1x vs JSON)`.
* **Click 2 (`0:20`) — Opportunistic 2G Reconnect Burst:**
  * Toggle **`[SIMULATE 2G BLIP (2s)]`** (or reconnect local relay).
  * **Visible Feedback on `/hq`:**
    * Top telemetry strip flashes **`LAST DELTA: 28 B · SYNCED`**.
    * `GPZ Praga-Północ` turns red (`DOWN`), and **4 quiet dependency paths ignite** with directional pulsing arcs!
    * Right-hand **Urgency Countdown Rail** populates immediately:
      1. `T+18m` — **Pompownia Strefowa Praga** *(UPS 18m)*
      2. `T+55m` — **Hala Ewakuacyjna OSiR Targówek** *(Cross-district feeder!)*
      3. `T+65m` — **Szpital Praski (SOR i Stacja Dializ)** *(Silo paper plan says `~~SAFE 240m diesel~~` — and power really is safe: the hospital generator holds ~12–48 h of fuel (typically ~24 h + fuel deliveries per § 30 MZ), so `240m` is simply the full 4-hour simulation window and the inner power ring stays solid. Cross-silo `WATER` loss still stops dialysis at `18m + 47m = 65m`: the dialysis station's reverse-osmosis (RO) unit needs continuous mains pressure, and its sterile post-RO buffer only finishes the running cycle.)*
      4. `T+82m` — **Węzeł LTE Praga-Centralna** *(Top bar amber clock ignites: **`📡 COMMS BLACKOUT IN: 82 MIN`** — catalog autonomy of the 48 V DC battery packs is 2–4 h, but older lead-acid cells lose 30–50% of capacity in December frost.)*
* **Click 3 (`0:40`) — Scrub Into the Future (`▶ PLAY 60×`):**
  * Click **`[▶ PLAY 60×]`** on the bottom `TERAZ → +4H` timeline scrubber (runs `T+0m → T+240m` in 4 seconds and stops at `+240m`, then drag back to `TERAZ`).
  * **Visible Feedback:** Judges watch Warsaw's right bank collapse wave-by-wave across the Vistula (`T+113m` even hits `Szpital Dziecięcy Kopernika` via cross-river pressure drop!) and cross into the red hatched **`COMMS BLACKOUT ZONE`** at `T+82m`.

---

## Minute 0:55 – 1:55 · Act II: Total Blackout Sync (QR + VHF Code) & Pessimistic CRDT Conflict

* **Click 4 (`1:00`) — Inject Parallel Offline Conflict (Clock Skew Trap):**
  * Street Patrol (`#103`, offline with +5 min drifted clock) reports `Pompownia Praga = BACKUP (40 min)`.
  * Meanwhile on the **Airplane-Mode Phone** (`Brygada #102` inside the concrete pump basement, zero signal), Presenter #2 taps **`Pompownia Praga`** → **`[AWARIA · 0m]`** + **`[⚡ Potrzeba Agregatu]`** → taps **`[POKAŻ QR / KOD RADIOWY]`**.
  * **Visible Feedback on Phone:** Displays **1 crisp static QR code** (`28 B`) AND the 19-char VHF voice-radio code: **`BRK1-N002-G000-90D5`**.
* **Click 5 (`1:20`) — Air-Gap Ingest at HQ (Camera QR Scan + Instant Radio-Code Fallback):**
  * On `/hq`, click **`[ODBIERZ OFFLINE: QR / RADIO]`** → hold the Airplane-Mode phone up to the laptop webcam for 1 second (or paste/type `BRK1-N002-G000-90D5` if stage spotlights glare on the phone glass!).
  * **Visible Feedback on `/hq`:**
    * Top bar flashes **`⚠ 1 CRDT CONFLICT`** in hazard amber/magenta; `Pompownia Praga` shows a striped conflict halo.
    * **Paper Plan Shattered Live:** `Szpital Praski` card crosses out static assumptions (`~~PLAN PDF: 240m / 65m~~`) and slams to **`REALIA Z TERENU: T+47m (ODCHYLENIE -18m)`** because the basement UPS failed at `0m` instead of catalog `18m`!
* **Click 6 (`1:38`) — Open Conflict Inspector Drawer & Resolve:**
  * Click **`[⚠ 1 CRDT CONFLICT]`** in top bar.
  * **Visible Feedback:** Side-by-side comparison shows:
    * *Patrol #103 (`18:14` drifted clock):* `BACKUP · 40 min` *(Naive LWW would pick this → fatal `+40m` error!)*
    * *Basement Crew #102 (`18:10` QR/Radio):* `DOWN · 0 min + REQ: GENERATOR` *(Active Safety-First Pessimistic Bound)*
  * Click **`[ZATWIERDŹ RAPORT BRYGADY #102 (0 MIN)]`** → emits causal `CONFLICT_RESOLVE` event closing both branches cleanly.

---

## Minute 1:55 – 3:00 · Act III: `BREAK CASCADE` Optimal Cut-Set & Closed-Loop Dispatch

* **Click 7 (`2:00`) — Compute Optimal Intervention (`<1 ms`):**
  * Point at available MCZK fleet (`2× Mobilny Agregat`, `1× Cysterna Wody`) in the right rail and click **`[⚡ BREAK CASCADE]`**.
  * **Hover over Recommended Plan (`2:10`):**
    * Notice `GPZ Praga` (`110 kV`) is grayed out (`canReceiveMobileGenerator: false` — physical realism!) and `Szpital Praski` power is skipped (its own diesel, ~24 h per § 30 MZ, outlasts the whole 4-hour window!).
    * Solver highlights **Choke Point #1: `Pompownia Praga` (`Agregat #1`, ETA `14m` vs `47m` hospital deadline = `+33m` safety margin!)** and **Choke Point #2: `Węzeł LTE Praga-Centralna` (`Agregat #2`, ETA `19m` vs `82m` blackout = `+63m` margin!)**.
    * **Counterfactual Preview:** Doomed red edges turn **dashed cyan (`RESCUED`)** across `Pompownia → Szpital Praski` and `Węzeł LTE Praga-Centralna`, plus the cross-river `Szpital Dziecięcy Kopernika`; downstream `POZ Jagiellońska` and `Schron SP 50` gain time (`T+75m → T+95m`, `T+90m → T+120m`). HUD displays (all values computed live by `solver.ts`):
      **`PREVENTABLE CASCADE CUT: 58.7% · SAVED: 82,700 OSÓB · 2 SZPITALE (PRASKI + KOPERNIKA) · COMMS BLACKOUT CLEARED`**.
* **Click 8 (`2:35`) — Dispatch & Arrest the Cascade:**
  * Click **`[ZADYSPOJ ZASOBY (56 B)]`**.
  * **Visible Feedback:**
    * The `GPZ → Pompownia → Szpital Praski` and `LTE Praga` arcs calm to steady cyan on the Warsaw map; `COMMS BLACKOUT` warning clears (`SAFE (>4h)`). Remaining red (`GPZ Praga` itself, `OSiR Targówek T+55m`) is honest: no trailer generator can feed a 110 kV bus — say so if asked.
    * `/field` view immediately receives the green mission card: **`MISJA AKTYWNA: PODŁĄCZ AGREGAT #1 → POMPOWNIA PRAGA (ETA 14 MIN)`** with a 1-tap **`[POTWIERDŹ PODPIĘCIE]`** button.
* **Click 9 (`2:50`) — Scrub `+4H` One Last Time:**
  * Drag timeline scrubber to `+240m` — `Szpital Praski Dializy` and `LTE Praga` stay cyan `RESCUED` (running on Agregat #1 / #2) through the entire 4-hour storm window. End demo.

---

## Stage Safety Fallbacks (Mandatory Built-In Guards)
1. **Glare-Proof Air-Gap Demo:** The `[ODBIERZ OFFLINE: QR / RADIO]` modal MUST support **both** live webcam `jsqr` scanning **and** 1-click/keyboard entry of the 19-char `BRK1-N002-G000-90D5` VHF radio code (+ a discreet `[Demo Preset: Load Basement QR Frame]` button in Chaos Panel if webcam permission is blocked by OS settings).
2. **Deterministic Reset:** Pressing `Shift + R` (or clicking `[RESET DEMO]` in Chaos Panel) wipes `IndexedDB` events and restores nominal `18:00` baseline in `<50 ms` for instant Q&A re-runs ("What if Żerań also fails? Let's click it live!").
