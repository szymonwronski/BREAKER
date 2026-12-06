# BREAKER — Harsh-Judge Q&A Playbook (`docs/QA_DEFENSE.md`)

> Memorize these 10 answers before the 3-minute finalist Q&A at 13:30 on Sunday. Every single one turns a skeptical mentor/judge trap into an architectural flex.

---

### Q0 (Mentor & Jury #1 Critique): *"Doesn't Warsaw already have all of this written out minute-by-minute in its Crisis Management Plan? Aren't you solving a non-problem?"*
**Answer (100% Fact-Checked Against Polish Law & NIK Audits):**  
1. **Mentor overestimates what is inside a statutory PZK (*Siatka Bezpieczeństwa* ≠ dynamic time model):** Under Poland's *2007 Crisis Management Act*, municipal and county *Plany Zarządzania Kryzysowego* (including Warsaw's PZK at *Stołeczne Centrum Bezpieczeństwa*) are **not** minute-by-minute cascading physics calculators! Their core is the **Siatka Bezpieczeństwa**—a static competency matrix (*Podmiot wiodący / współpracujący*: *"who is in charge and whom to call"*) where power outages, water failures, and telecom blackouts live in **separate table rows**, plus static phonebooks and generator inventories.
2. **Confirmed by official NIK (Najwyższa Izba Kontroli) audits:** NIK's audits on municipal **"wodny blackout"** (power-loss impact on water supply) and on the **September 2024 Kłodzko/Opolszczyzna floods** explicitly found that most local governments *never analyzed* how power failures cascade into water loss, relied on outdated "drawer" binders, and lacked real-time information flow between infrastructure operators and crisis HQs—especially when real buffers (aged/cold UPS dying at `0m` instead of catalog `18m`) diverge from nominal specs.
3. **Cross-Operator SCADA Silos & 380 Crisis Centers (314 `PCZK` + 66 `MCZK`):** Even in Warsaw (24/7 MSK/SCB), power (`Stoen / PGE`), water (`MPWiK`), heating (`Veolia`), LTE (`4 private telcos`), and hospitals (`City, Marshal, Ministry`) run **separate internal dispatch systems** coordinated by phone/TETRA—and in the **380 crisis centers (314 county `PCZK` + 66 city `MCZK`)**—above all the county ones—2–3 duty officers have only a static Word/PDF binder and OSP radios when LTE drops.

---

### Q1: *"You can't predict when a transformer will randomly blow up! Isn't 'predictive failure' fake?"*
**Answer:**  
BREAKER never predicts the random external trigger—it enters action **the second the first failure is confirmed** (e.g., storm trips `GPZ Praga` at `18:00`) and deterministically computes **when downstream backup buffers (18m pump UPS, 47m sterile post-RO water buffer at the hospital dialysis station, 82m winter-derated LTE batteries) will run dry over the next 4 hours**. Nobody dies in minute 1; they die in minute 65 from hidden cross-sector dependencies (`Power → Water → Dialysis`).

---

### Q2: *"Where do you get real city dependency data? Utility feeder maps are classified!"*
**Answer:**  
1. Facility locations and buffer norms come from **open public sources** (OpenStreetMap `power=substation` / `amenity=hospital` / `water_works` + UKE's public `BTSearch` LTE base-station registry).
2. Exact medium-voltage feeder cables and MPWiK pipe ties *are* classified security data held by Stoen, MPWiK, and Warsaw's MCZK—**and that is the #1 reason BREAKER is 100% On-Premise & Offline-First with zero external cloud!** No Polish city can upload classified critical-infrastructure vulnerability graphs to AWS or OpenAI. BREAKER runs locally inside the crisis center (`bring-your-own-topology` JSON/GIS import), while our demo ships with a transparent zonal model of Warsaw plus live 2-tap field edge overrides.

---

### Q3: *"If it's 'zero cloud / local', how does it sync when internet is available—and do staff have to refresh the page every day before a blackout?"*
**Answer:**  
* **"Zero external cloud" ≠ "zero network":** Each county/city crisis center (**PCZK / MCZK**— 380 permanent **24/7/365** units across Poland: 314 county `PCZK` + 66 city `MCZK` under the *Crisis Management Act*, such as Warsaw's *Stołeczne Centrum Bezpieczeństwa*) hosts its own lightweight on-premise sync relay on backup power. Outside major blackouts, they use BREAKER daily for routine outages and **winter stress-testing** (*"Which 2 substations put the most hospital beds at risk?"*).
* **No daily manual refresh:** Static topology changes once a quarter, syncing automatically on station Wi-Fi.
* **Topology never crosses the wire:** During a crisis, only **28-byte numeric deltas** (`nodeId: 2 | DOWN | 0m`) sync over LTE, LAN, QR, or radio—even if intercepted, a 28-byte packet reveals zero city schematics, and field phones don't even need the classified city dependency graph to submit reports.

---

### Q4: *"What if EVERYTHING is down—zero LTE, zero Wi-Fi—how does a hospital or unmanned pumping station send a request?"*
**Answer (Two-layer knockout):**  
1. **First—and this is why BREAKER beats every crowd-reporting app in this room:** **The hospital doesn't HAVE to send a request!** In a reactive app, a blacked-out hospital vanishes in radio silence and dies unnoticed. In BREAKER, the moment HQ knows `GPZ Praga` tripped (from a single Stoen radio call), BREAKER *already* sees `Szpital Praski`'s water timer ticking down from 65 minutes in total silence!
2. **Second—when a crew at a pumping station or hospital SOR *does* need to report an unexpected local failure (e.g., UPS died early at `0m` instead of `18m`) with zero internet:**
   * **Minutes `0–82`:** Power is out, but LTE towers still run on batteries—congested 4G drops heavy web apps, yet a **28-byte binary frame** slips through 2G/LTE effortlessly, or flushes automatically the second a van drives 1 km into an adjacent powered district.
   * **Total Blackout (`>82m`):** Every ambulance arriving at SOR or passing OSP truck scans **1 static QR code** (`<280 B` for 10 events), **OR** the SOR/crew dictates the **19-character CRC-16 checksummed Radio Code** (`BRK1-N002-G000-90D5`) in **4 seconds over standard VHF/TETRA emergency radio**—typed into HQ to trigger the exact same CRDT merge!

---

### Q5: *"You're sending a portable generator to fix a power outage? You can't power a 110 kV GPZ substation with a trailer generator!"*
**Answer:**  
Exactly—and we modeled that explicitly (`canReceiveMobileGenerator: false` on all 110 kV GPZ nodes). Our `BREAK CASCADE` solver **never** targets high-voltage substations; it targets **downstream medium/low-voltage choke points** (`Pompownia Strefowa` 150–250 kVA booster pumps and `Węzeł LTE` towers) where a trailer generator physically connects in 15 minutes and saves the entire downstream hospital chain.

---

### Q6: *"Why not just use Last-Write-Wins timestamps when syncing offline reports?"*
**Answer:**  
In a blackout without NTP, smartphone clocks drift. In our benchmarked scenario, Street Patrol's clock is `+5 min` fast and estimates `Pompownia = 40m backup`, while the basement crew sees `0m (DEAD)`. Naive LWW picks the higher timestamp and tells HQ the hospital has `87 minutes` instead of `47 minutes`—killing dialysis patients! BREAKER uses causal `parentHash` tracking + a **Safety-First Pessimistic CRDT**: concurrent forks raise an explicit `CONFLICT` alert and automatically alarm on the **worst-case bound (`0m`)** until a coordinator verifies and closes the fork.

---

### Q7: *"Won't combinatorial optimization over a whole city freeze the browser?"*
**Answer:**  
We spiked and benchmarked it (`docs/SPIKE.md`): by pruning candidate targets strictly to *threatened, physically compatible nodes* (`failsAtMinute <= horizon`), `BREAK CASCADE` evaluates the 22-node Warsaw district in **`0.35 ms`** and a 132-node full metropolitan grid in **`5.68 ms`** (`35.3x` faster than unpruned search)—well inside a single 60 FPS browser frame on a standard laptop offline.

---

### Q8: *"Polish hospitals must keep a 12-hour water reserve (§ 29 MZ) and a generator for at least a day (§ 30 MZ). Where do 47 minutes come from?"*
**Answer:**  
1. **Power: we agree, and the model shows it.** A hospital generator realistically holds ~12–48 h of fuel (typically ~24 h, plus fuel deliveries under § 30 MZ). In BREAKER `240m` is simply the full 4-hour simulation window, so `Szpital Praski`'s inner power ring stays fully safe for the whole run.
2. **Water: § 29 MZ covers domestic water, not dialysis.** The 12-hour reserve is for drinking and sanitary use. The dialysis station needs **continuous mains pressure** feeding its reverse-osmosis (RO) system, at 120–190 L per treatment. The sterile buffer after RO is deliberately small, because stored purified water grows biofilm and endotoxins, so it only lasts long enough to finish the running cycle. When the pump drops (`T+18m`), that buffer gives `47m`, and dialysis stops at `T+65m`.
3. **Say (PL):** *„Prąd jest bezpieczny — agregat ma paliwo na dobę i pokrywa całe 4-godzinne okno symulacji. Ale § 29 dotyczy wody bytowej. W Szpitalu Praskim, na stacji dializ, odwrócona osmoza potrzebuje ciągłego ciśnienia z sieci, a sterylny bufor po RO jest celowo mały, żeby nie hodować biofilmu. Starcza na dokończenie bieżącego cyklu — 47 minut.”*

---

### Q9: *"LTE base stations hold 2–4 hours on batteries. Why only 82 minutes?"*
**Answer:**  
2–4 h is the catalog autonomy of the 48 V DC battery packs at room temperature. Many sites still run older lead-acid cells, and in December frost those realistically lose 30–50% of their capacity, while an outage drives traffic up as everyone calls at once. `82m` is that winter-derated figure. It is also a single `localBufferMinutes` value in the topology JSON: a telco that knows its real autonomy overrides it in one edit, or a field crew reports it live in 2 taps.
**Say (PL):** *„Katalogowo 2–4 godziny na pakietach 48 V DC, ale to w temperaturze pokojowej. W grudniowym mrozie starsze akumulatory kwasowo-ołowiowe tracą realnie 30–50% pojemności — stąd 82 minuty. To jedna liczba w topologii; operator poprawia ją jednym wpisem.”*
