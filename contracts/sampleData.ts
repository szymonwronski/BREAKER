/**
 * BREAKER — Seeded Warsaw Topology & Demo Story Event Log
 * Owner: Engine Engineer / Data Owner
 *
 * Contains:
 *  1. `WARSAW_MCZK_INSTANCE`: 22 real Warsaw critical infrastructure anchors
 *     (OpenStreetMap / UKE coordinates) across Praga-Północ, Targówek & Śródmieście.
 *  2. `DEFAULT_EMERGENCY_ASSETS`: 2 mobile trailer generators + 1 water tanker.
 *  3. `DEMO_SCENARIO_EVENTS`: Exact 18:00 -> 18:35 winter storm & parallel CRDT
 *     conflict sequence matching docs/DEMO.md.
 */

import type {
  BreakerEvent,
  EmergencyAsset,
} from './api.ts';
import type { AdministrativeInstance } from './schema.ts';
import { encodeEventToBytes } from './wireCodec.ts';

export const WARSAW_MCZK_INSTANCE: AdministrativeInstance = {
  instanceId: 'mczk-warszawa',
  name: 'Stołeczne Centrum Bezpieczeństwa (MCZK Warszawa)',
  level: 'MCZK_CITY',
  topologyVersion: '2026.12-praga-srodmiescie',
  lastUpdatedIso: '2026-12-01T08:00:00Z',
  zones: [
    { id: 'PRAGA_POLNOC', name: 'Praga-Północ', centerLat: 52.2565, centerLng: 21.0365 },
    { id: 'TARGOWEK', name: 'Targówek / Bródno', centerLat: 52.2845, centerLng: 21.0450 },
    { id: 'SRODMIESCIE', name: 'Śródmieście / Wola', centerLat: 52.2319, centerLng: 21.0067 },
  ],
  nodes: [
    /* ==================== ZONE 1: PRAGA-PÓŁNOC (PRIMARY DEMO CASCADE) ==================== */
    {
      id: 'gpz-praga-polnoc',
      numericId: 1,
      name: 'GPZ Praga-Północ (110/15 kV)',
      shortLabel: 'GPZ Praga',
      zone: 'PRAGA_POLNOC',
      type: 'SUBSTATION_GPZ',
      silhouette: 'HEXAGON',
      lat: 52.2618,
      lng: 21.0332,
      peopleAffected: 48000,
      criticalityWeight: 95,
      canReceiveMobileGenerator: false, // Realism: 110 kV substation cannot run off a trailer gen!
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [],
    },
    {
      id: 'pompownia-praga',
      numericId: 2,
      name: 'Pompownia Strefowa MPWiK Praga',
      shortLabel: 'Pompownia Praga',
      zone: 'PRAGA_POLNOC',
      type: 'WATER_PUMP',
      silhouette: 'DIAMOND',
      lat: 52.2512,
      lng: 21.0428,
      peopleAffected: 38400,
      criticalityWeight: 90,
      canReceiveMobileGenerator: true, // Choke-point cut-set target #1!
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-pomp-praga-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc'],
          localBufferMinutes: 18, // 18m control/booster UPS -> fails at T+18m
          provenance: 'OSM_ZONAL_MODEL',
          notes: 'Zasilanie pomp strefowych 15 kV + krótki UPS podtrzymujący.',
        },
      ],
    },
    {
      id: 'agregat-szpital-praski',
      numericId: 3,
      name: 'Agregat Diesla Szpitala Praskiego (400 kVA)',
      shortLabel: 'Gen. Szpital Praski',
      zone: 'PRAGA_POLNOC',
      type: 'BACKUP_SOURCE',
      silhouette: 'CIRCLE_BOLT',
      lat: 52.2554,
      lng: 21.0308,
      peopleAffected: 0,
      criticalityWeight: 60,
      canReceiveMobileGenerator: false,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-gen-praski-fuel',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc'],
          localBufferMinutes: 240, // Realnie ~24h paliwa (§ 30 MZ); 240m = pełne 4h okno symulacji
          provenance: 'OPERATOR_GIS_CIM',
        },
      ],
    },
    {
      id: 'szpital-praski-dializy',
      numericId: 4,
      name: 'Szpital Praski (SOR i Stacja Dializ)',
      shortLabel: 'Szpital Praski',
      zone: 'PRAGA_POLNOC',
      type: 'MEDICAL',
      silhouette: 'SQUARE_CROSS',
      lat: 52.2548,
      lng: 21.0285,
      peopleAffected: 1450,
      criticalityWeight: 100,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-szp-praski-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc', 'agregat-szpital-praski'],
          localBufferMinutes: 15, // Internal medical UPS after diesel runs dry
          provenance: 'OPERATOR_GIS_CIM',
        },
        {
          ruleId: 'r-szp-praski-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['pompownia-praga'],
          localBufferMinutes: 47, // 18m pump UPS + 47m hospital hydro-tank = T+65m failure!
          provenance: 'OSM_ZONAL_MODEL',
          notes: 'Stacja dializ (odwrócona osmoza RO) i sterylizacja wymagają ciągłego ciśnienia wody — sterylny bufor po RO wystarcza na ~47 min.',
        },
      ],
    },
    {
      id: 'lte-praga-centralna',
      numericId: 5,
      name: 'Węzeł Bazowy LTE/TETRA Praga-Centralna',
      shortLabel: 'LTE Praga',
      zone: 'PRAGA_POLNOC',
      type: 'TELECOM_LTE',
      silhouette: 'TRIANGLE',
      lat: 52.2581,
      lng: 21.0389,
      peopleAffected: 42000,
      criticalityWeight: 88,
      canReceiveMobileGenerator: true, // Choke-point cut-set target #2 (prevents comms blackout)!
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-lte-praga-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc'],
          localBufferMinutes: 82, // Comms Blackout Horizon = T+82m!
          provenance: 'OSM_ZONAL_MODEL',
          notes: 'Baterie 48 V DC stacji bazowej (w zimowym mrozie pojemność spada o 30–50% z 2–4h) — po 82 min zanik GSM/LTE w strefie.',
        },
      ],
    },
    {
      id: 'przychodnia-jagiellonska',
      numericId: 6,
      name: 'Przychodnia i Nocna Pomoc Jagiellońska',
      shortLabel: 'POZ Jagiellońska',
      zone: 'PRAGA_POLNOC',
      type: 'MEDICAL',
      silhouette: 'SQUARE_CROSS',
      lat: 52.2645,
      lng: 21.0301,
      peopleAffected: 3200,
      criticalityWeight: 72,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-poz-jag-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc'],
          localBufferMinutes: 95,
          provenance: 'OSM_ZONAL_MODEL',
        },
        {
          ruleId: 'r-poz-jag-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['pompownia-praga'],
          localBufferMinutes: 75, // 18 + 75 = T+93m
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },
    {
      id: 'schron-sp50-praga',
      numericId: 7,
      name: 'Punkt Schronienia SP nr 50 (Jagiellońska)',
      shortLabel: 'Schron SP 50',
      zone: 'PRAGA_POLNOC',
      type: 'SHELTER',
      silhouette: 'OCTAGON',
      lat: 52.2598,
      lng: 21.0345,
      peopleAffected: 650,
      criticalityWeight: 68,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-schron-sp50-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc'],
          localBufferMinutes: 120,
          provenance: 'OSM_ZONAL_MODEL',
        },
        {
          ruleId: 'r-schron-sp50-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['pompownia-praga'],
          localBufferMinutes: 90, // 18 + 90 = T+108m
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },
    {
      id: 'wezel-cieplny-praga',
      numericId: 8,
      name: 'Komora Ciepłownicza Praga-Port',
      shortLabel: 'Ciepło Praga',
      zone: 'PRAGA_POLNOC',
      type: 'DISTRICT_HEATING',
      silhouette: 'OCTAGON',
      lat: 52.2495,
      lng: 21.0315,
      peopleAffected: 19000,
      criticalityWeight: 65,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-cieplo-praga-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc'],
          localBufferMinutes: 130, // Thermal inertia in insulated pipes
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },

    /* ==================== ZONE 2: TARGÓWEK / BRÓDNO (CROSS-ZONE CASCADE) ==================== */
    {
      id: 'gpz-zeran',
      numericId: 9,
      name: 'GPZ Żerań / EC Żerań (110 kV)',
      shortLabel: 'GPZ Żerań',
      zone: 'TARGOWEK',
      type: 'SUBSTATION_GPZ',
      silhouette: 'HEXAGON',
      lat: 52.2952,
      lng: 21.0085,
      peopleAffected: 65000,
      criticalityWeight: 96,
      canReceiveMobileGenerator: false,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [],
    },
    {
      id: 'pompownia-targowek',
      numericId: 10,
      name: 'Przepompownia Wody Targówek-Fabryczny',
      shortLabel: 'Pompownia Targówek',
      zone: 'TARGOWEK',
      type: 'WATER_PUMP',
      silhouette: 'DIAMOND',
      lat: 52.2735,
      lng: 21.0562,
      peopleAffected: 29000,
      criticalityWeight: 82,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-pomp-targ-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc', 'gpz-zeran'], // Dual-fed OR gate! Survives if GPZ Żerań stays UP
          localBufferMinutes: 25,
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },
    {
      id: 'agregat-brodnowski',
      numericId: 11,
      name: 'Zespół Prądotwórczy Szpitala Bródnowskiego',
      shortLabel: 'Gen. Bródnowski',
      zone: 'TARGOWEK',
      type: 'BACKUP_SOURCE',
      silhouette: 'CIRCLE_BOLT',
      lat: 52.2918,
      lng: 21.0442,
      peopleAffected: 0,
      criticalityWeight: 65,
      canReceiveMobileGenerator: false,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-gen-brod-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-zeran'],
          localBufferMinutes: 300,
          provenance: 'OPERATOR_GIS_CIM',
        },
      ],
    },
    {
      id: 'szpital-brodnowski',
      numericId: 12,
      name: 'Mazowiecki Szpital Bródnowski (SOR / OIOM)',
      shortLabel: 'Szpital Bródnowski',
      zone: 'TARGOWEK',
      type: 'MEDICAL',
      silhouette: 'SQUARE_CROSS',
      lat: 52.2910,
      lng: 21.0425,
      peopleAffected: 2100,
      criticalityWeight: 99,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-szp-brod-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-zeran', 'agregat-brodnowski'],
          localBufferMinutes: 20,
          provenance: 'OPERATOR_GIS_CIM',
        },
        {
          ruleId: 'r-szp-brod-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['pompownia-targowek'],
          localBufferMinutes: 60,
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },
    {
      id: 'lte-targowek',
      numericId: 13,
      name: 'Węzeł LTE Bródno-Kondratowicza',
      shortLabel: 'LTE Bródno',
      zone: 'TARGOWEK',
      type: 'TELECOM_LTE',
      silhouette: 'TRIANGLE',
      lat: 52.2882,
      lng: 21.0385,
      peopleAffected: 51000,
      criticalityWeight: 84,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-lte-targ-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-zeran'],
          localBufferMinutes: 95,
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },
    {
      id: 'schron-osir-targowek',
      numericId: 14,
      name: 'Hala Ewakuacyjna OSiR Targówek',
      shortLabel: 'Schron OSiR',
      zone: 'TARGOWEK',
      type: 'SHELTER',
      silhouette: 'OCTAGON',
      lat: 52.2788,
      lng: 21.0372,
      peopleAffected: 900,
      criticalityWeight: 70,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-osir-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-praga-polnoc'], // Fed from Praga GPZ across district border!
          localBufferMinutes: 55, // Degrades when Praga GPZ fails -> fails at T+55m!
          provenance: 'OSM_ZONAL_MODEL',
        },
        {
          ruleId: 'r-osir-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['pompownia-praga'],
          localBufferMinutes: 80,
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },

    /* ==================== ZONE 3: ŚRÓDMIEŚCIE / WOLA (LEFT-BANK REFERENCE) ==================== */
    {
      id: 'gpz-towarowa',
      numericId: 15,
      name: 'GPZ Towarowa / Śródmieście (110 kV)',
      shortLabel: 'GPZ Towarowa',
      zone: 'SRODMIESCIE',
      type: 'SUBSTATION_GPZ',
      silhouette: 'HEXAGON',
      lat: 52.2302,
      lng: 20.9852,
      peopleAffected: 85000,
      criticalityWeight: 98,
      canReceiveMobileGenerator: false,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [],
    },
    {
      id: 'stacja-filtrow-mpwik',
      numericId: 16,
      name: 'Stacja Uzdatniania Wody „Filtry” MPWiK',
      shortLabel: 'SUW Filtry',
      zone: 'SRODMIESCIE',
      type: 'WATER_PUMP',
      silhouette: 'DIAMOND',
      lat: 52.2215,
      lng: 20.9965,
      peopleAffected: 140000,
      criticalityWeight: 99,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-filtry-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-towarowa', 'agregat-filtry'],
          localBufferMinutes: 30,
          provenance: 'OPERATOR_GIS_CIM',
        },
      ],
    },
    {
      id: 'agregat-filtry',
      numericId: 17,
      name: 'Elektrownia Rezerwowa SUW Filtry',
      shortLabel: 'Gen. Filtry',
      zone: 'SRODMIESCIE',
      type: 'BACKUP_SOURCE',
      silhouette: 'CIRCLE_BOLT',
      lat: 52.2202,
      lng: 20.9942,
      peopleAffected: 0,
      criticalityWeight: 75,
      canReceiveMobileGenerator: false,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-gen-filtry-fuel',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-towarowa'],
          localBufferMinutes: 360,
          provenance: 'OPERATOR_GIS_CIM',
        },
      ],
    },
    {
      id: 'agregat-wum-banacha',
      numericId: 18,
      name: 'Agregaty UCK WUM Banacha (2x 800 kVA)',
      shortLabel: 'Gen. Banacha',
      zone: 'SRODMIESCIE',
      type: 'BACKUP_SOURCE',
      silhouette: 'CIRCLE_BOLT',
      lat: 52.2108,
      lng: 20.9835,
      peopleAffected: 0,
      criticalityWeight: 80,
      canReceiveMobileGenerator: false,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-gen-banacha',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-towarowa'],
          localBufferMinutes: 360,
          provenance: 'OPERATOR_GIS_CIM',
        },
      ],
    },
    {
      id: 'szpital-banacha',
      numericId: 19,
      name: 'UCK WUM Szpital Kliniczny Banacha (OIOM)',
      shortLabel: 'UCK Banacha',
      zone: 'SRODMIESCIE',
      type: 'MEDICAL',
      silhouette: 'SQUARE_CROSS',
      lat: 52.2098,
      lng: 20.9819,
      peopleAffected: 2800,
      criticalityWeight: 100,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-banacha-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-towarowa', 'agregat-wum-banacha'],
          localBufferMinutes: 20,
          provenance: 'OPERATOR_GIS_CIM',
        },
        {
          ruleId: 'r-banacha-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['stacja-filtrow-mpwik'],
          localBufferMinutes: 55,
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },
    {
      id: 'szpital-kopernika',
      numericId: 20,
      name: 'Warszawski Szpital dla Dzieci (Kopernika)',
      shortLabel: 'Szp. Dziecięcy',
      zone: 'SRODMIESCIE',
      type: 'MEDICAL',
      silhouette: 'SQUARE_CROSS',
      lat: 52.2375,
      lng: 21.0212,
      peopleAffected: 850,
      criticalityWeight: 97,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-kopernik-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-towarowa'],
          localBufferMinutes: 180,
          provenance: 'OSM_ZONAL_MODEL',
        },
        {
          ruleId: 'r-kopernik-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['stacja-filtrow-mpwik', 'pompownia-praga'], // Cross-Vistula pressure sensitivity!
          localBufferMinutes: 95, // 18 + 95 = T+113m if Praga booster drops cross-river pressure!
          provenance: 'OSM_ZONAL_MODEL',
          notes: 'Wrażliwość ciśnieniowa wschodniego odcinka magistrali Powiśle–Praga.',
        },
      ],
    },
    {
      id: 'lte-pkin-centrum',
      numericId: 21,
      name: 'Węzeł Łączności TETRA/LTE Śródmieście (PKiN)',
      shortLabel: 'TETRA/LTE PKiN',
      zone: 'SRODMIESCIE',
      type: 'TELECOM_LTE',
      silhouette: 'TRIANGLE',
      lat: 52.2318,
      lng: 21.0060,
      peopleAffected: 110000,
      criticalityWeight: 95,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: false,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-lte-pkin-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-towarowa'],
          localBufferMinutes: 150,
          provenance: 'OPERATOR_GIS_CIM',
        },
      ],
    },
    {
      id: 'schron-osir-polna',
      numericId: 22,
      name: 'Punkt Ewakuacyjny OSiR Polna',
      shortLabel: 'Schron Polna',
      zone: 'SRODMIESCIE',
      type: 'SHELTER',
      silhouette: 'OCTAGON',
      lat: 52.2165,
      lng: 21.0155,
      peopleAffected: 750,
      criticalityWeight: 66,
      canReceiveMobileGenerator: true,
      canReceiveWaterTanker: true,
      defaultStatus: 'UP',
      dependencies: [
        {
          ruleId: 'r-polna-pwr',
          resource: 'POWER',
          gate: 'OR',
          inputNodeIds: ['gpz-towarowa'],
          localBufferMinutes: 110,
          provenance: 'OSM_ZONAL_MODEL',
        },
        {
          ruleId: 'r-polna-water',
          resource: 'WATER',
          gate: 'AND',
          inputNodeIds: ['stacja-filtrow-mpwik'],
          localBufferMinutes: 85,
          provenance: 'OSM_ZONAL_MODEL',
        },
      ],
    },
  ],
};

export const DEFAULT_EMERGENCY_ASSETS: readonly EmergencyAsset[] = [
  {
    id: 'gen-mobilny-1',
    numericAssetId: 1,
    name: 'Agregat Mobilny #1 (250 kVA · PSP)',
    kind: 'MOBILE_GENERATOR',
    providesResource: 'POWER',
    addedBufferMinutes: 360,
    etaMinutes: 14,
    assignedToNodeId: null,
  },
  {
    id: 'gen-mobilny-2',
    numericAssetId: 2,
    name: 'Agregat Mobilny #2 (160 kVA · MCZK)',
    kind: 'MOBILE_GENERATOR',
    providesResource: 'POWER',
    addedBufferMinutes: 360,
    etaMinutes: 19,
    assignedToNodeId: null,
  },
  {
    id: 'cysterna-mpwik-1',
    numericAssetId: 3,
    name: 'Cysterna Wody Pitnej #1 (10 000 L · MPWiK)',
    kind: 'WATER_TANKER',
    providesResource: 'WATER',
    addedBufferMinutes: 240,
    etaMinutes: 22,
    assignedToNodeId: null,
  },
];

/* ============================================================================
 * SEEDED DEMO EVENT TIMELINE (18:00 -> 18:12 Winter Storm on Praga-Północ)
 * ========================================================================== */

const DEMO_EPOCH_18_00 = Date.parse('2026-12-05T17:00:00Z'); // 18:00 CET

/** Step 1 (18:04): Crew A (#101) reports GPZ Praga-Północ DOWN offline (28 B). */
export const DEMO_EVENT_1_GPZ_DOWN: BreakerEvent = encodeEventToBytes({
  protocolVersion: 1,
  eventType: 'STATUS_REPORT',
  nodeNumericId: 1, // gpz-praga-polnoc
  status: 'DOWN',
  requestedResource: 'REPAIR_CREW',
  bufferMinutes: 0,
  hlc: { wallTimeMs: DEMO_EPOCH_18_00 + 4 * 60_000, logicalCounter: 1, actorId: 101 },
  parentHash: 0,
  payloadMeta: 0,
}).event;

/**
 * Step 2a (18:09, OFFLINE PARTITION): Street Patrol (#103, skewed clock +5m!)
 * optimistically estimates Pompownia Praga is still on backup for 40 minutes.
 */
export const DEMO_EVENT_2A_PUMP_OPTIMISTIC: BreakerEvent = encodeEventToBytes({
  protocolVersion: 1,
  eventType: 'STATUS_REPORT',
  nodeNumericId: 2, // pompownia-praga
  status: 'BACKUP',
  requestedResource: 'NONE',
  bufferMinutes: 40,
  hlc: { wallTimeMs: DEMO_EPOCH_18_00 + 14 * 60_000, logicalCounter: 1, actorId: 103 }, // Clock skewed +5m ahead!
  parentHash: 0, // Did not see Crew B's report -> parallel conflict!
  payloadMeta: 0,
}).event;

/**
 * Step 2b (18:10, OFFLINE BASEMENT -> QR SYNC): MPWiK Crew B (#102) inside the
 * pumping station basement sees the UPS tripped immediately (0 min left) and
 * requests a Mobile Generator! Notice wallTimeMs is EARLIER than Patrol #103's
 * skewed clock — naive Last-Write-Wins would dangerously ignore this!
 */
export const DEMO_EVENT_2B_PUMP_DEAD_CONFLICT: BreakerEvent = encodeEventToBytes({
  protocolVersion: 1,
  eventType: 'RESOURCE_REQUEST',
  nodeNumericId: 2, // pompownia-praga
  status: 'DOWN',
  requestedResource: 'MOBILE_GENERATOR',
  bufferMinutes: 0,
  hlc: { wallTimeMs: DEMO_EPOCH_18_00 + 10 * 60_000, logicalCounter: 1, actorId: 102 },
  parentHash: 0, // Same parentHash (0) -> deterministic parallel CRDT conflict!
  payloadMeta: 0,
}).event;

export const DEMO_SCENARIO_EVENTS: readonly BreakerEvent[] = [
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
];
