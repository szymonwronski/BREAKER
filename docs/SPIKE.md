# BREAKER — Technical Spike Report (`docs/SPIKE.md`)

> **Verdict:** **GO (High Confidence)**  
> **Spike Script:** `scripts/spike.ts` (executable locally via `node scripts/spike.ts` or `bun run scripts/spike.ts`)  
> **Environment Measured:** Windows, TypeScript strict mode, zero external runtime dependencies.

---

## 1. The Riskiest Technical Questions Tested

Before committing 4 engineers for 24 hours, we tested the three assumptions capable of breaking the live demo or failing pre-elimination code inspection:
1. **Combinatorial Solver Latency (`BREAK CASCADE`):** Will client-side `AND`/`OR` lag-time propagation + multi-asset cut-set search freeze the browser UI thread (`>16.6 ms` frame budget), especially if scaled from our 22-node demo district to a full 130+ node metropolitan graph?
2. **Clock-Skew Conflict Safety:** During a blackout without NTP, does our causal `parentHash` + Pessimistic CRDT deterministically catch parallel conflicting field reports where naive Last-Write-Wins (LWW) would fail dangerously?
3. **28-Byte Binary Wire & Air-Gap Fidelity:** Can we pack full causal CRDT metadata + CRC-32 into 28 bytes so 10 events fit in a single static QR code AND a single emergency request fits in a checksummed VHF voice-radio string?

---

## 2. Measured Benchmark Results

### A. `BREAK CASCADE` Cut-Set Solver Speed (Pruned vs Unpruned Discovery)

| Topology Scale | Search Strategy | Combinations Evaluated | Measured Time | 60 FPS Safe (`<16 ms`)? | Optimal Pair Found |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **22-Node Warsaw Demo** (`WARSAW_MCZK_INSTANCE`) | Unpruned (`all canReceiveGen`) | `105` | **`1.467 ms`** | YES | `pompownia-praga` + `lte-praga-centralna` |
| **22-Node Warsaw Demo** (`WARSAW_MCZK_INSTANCE`) | **Threatened-Only Pruned** | **`28`** | **`0.354 ms`** | **YES (`47x` under budget)** | `pompownia-praga` + `lte-praga-centralna` |
| **132-Node Full Metro Stress** (6× linked districts) | Unpruned brute-force | `4,005` | `200.84 ms` | **NO (UI jank on hover)** | Identical |
| **132-Node Full Metro Stress** (6× linked districts) | **Threatened-Only Pruned** | **`120`** | **`5.68 ms`** | **YES (`35.3x` speedup!)** | Identical |

* **Architectural Rule Unlocked by Spike:**  
  `src/engine/solver.ts` **MUST** pre-filter candidate target nodes to `node.canReceiveMobileGenerator && baselineForecast.failsAtMinute !== null && baselineForecast.failsAtMinute <= horizonMinutes` (and `etaMinutes <= failsAtMinute` for non-zero buffers). Because unaffected nodes (`failsAtMinute === null`) have zero marginal cascade benefit, pruning is **100% mathematically lossless** while delivering a **`35.3x` speedup** (`5.68 ms` even at full 132-node city scale).

### B. Cascade Accuracy & Clock-Skew Conflict Proof (`Warsaw Praga Story`)

* **After `GPZ Praga-Północ = DOWN` (`T=0`):**
  * `Pompownia Strefowa Praga` fails at **`T+18 min`** (18m UPS).
  * `Hala OSiR Targówek` fails at **`T+55 min`** (cross-district feeder).
  * `Szpital Praski (Dializy)` fails at **`T+65 min`** (`18m` pump + `47m` hospital water tank — despite `240m` hospital diesel generator!).
  * `Węzeł LTE Praga-Centralna` fails at **`T+82 min`** (**Comms Blackout Horizon**).
* **After Parallel Offline Conflict on `Pompownia Praga`:**
  * Street Patrol `#103` (clock drifted `+5 min` ahead, `18:14`) reports `BACKUP · 40 min` (`parentHash = 0`).
  * Basement Crew `#102` (`18:10`, accurate clock) reports `DOWN · 0 min + REQ: GENERATOR` (`parentHash = 0`).
  * **Naive LWW Result:** Picks Patrol `#103` due to higher timestamp → predicts hospital failure at **`T+87 min`** (**a fatal `+40 min` overestimate!**).
  * **BREAKER Pessimistic CRDT Result:** Detects two unmerged leaves sharing `parentHash = 0`, raises `dispute != null`, and computes hospital failure at **`T+47 min`** (`0 + 47`), giving crews exact real-world lead time (`14m` generator ETA vs `47m` deadline = `+33m` safety margin).

### C. Wire Compression, QR Density & VHF Radio Checksum

| Metric | Measured Value | Target / Limit | Result |
| :--- | :---: | :---: | :---: |
| Single `BreakerEvent` binary size | **`28 bytes`** | `<= 32 bytes` | **PASS (`10.1x` smaller than `282 B` JSON)** |
| 3-event demo batch (raw / Base64) | **`84 B` / `112 chars`** | `< 150 chars` (QR v6-M) | **PASS (coarse QR, instant webcam lock)** |
| 10-event district batch (raw / Base64) | **`280 B` / `376 chars`** | `< 400 chars` (1 static QR) | **PASS (single static QR v13-M)** |
| 1-bit wire corruption detection (`CRC-32`) | **`100% rejected`** | Zero silent corruption | **PASS** |
| VHF Voice Radio Code (`BRK1-N002-G000-90D5`) | **`19 chars`** | `< 20 chars` (~4s by voice) | **PASS (`CRC-16` caught 1-char mishear `N002->N003`)** |

---

## 3. Final Go / No-Go Decision

**GO.** Every high-risk algorithmic, cryptographic-integrity, and byte-budget requirement is already proven in pure zero-dependency TypeScript (`contracts/wireCodec.ts` + `scripts/spike.ts`). Engineers 1 and 2 can lift the spike reference algorithms directly into `src/engine/` and `src/sync/` and spend their remaining budget on edge cases, tests, and UX polish.
