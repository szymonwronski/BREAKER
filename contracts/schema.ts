/**
 * BREAKER — Domain & Topology Schema Contracts
 * Owner: Lead Architect (locked shared contract; PR required to change)
 *
 * Models a county/city crisis center's (MCZK / PCZK) local critical
 * infrastructure dependency graph with AND/OR gates and lag-time buffers.
 */

export type ZoneId = 'PRAGA_POLNOC' | 'TARGOWEK' | 'SRODMIESCIE';

export type NodeType =
  | 'SUBSTATION_GPZ'
  | 'WATER_PUMP'
  | 'TELECOM_LTE'
  | 'MEDICAL'
  | 'SHELTER'
  | 'DISTRICT_HEATING'
  | 'BACKUP_SOURCE';

/**
 * Distinct geometric silhouettes so stressed / colorblind operators never
 * rely on color alone (BHL Design & Stress-UX 20% criterion).
 */
export type NodeSilhouette =
  | 'HEXAGON'       // Power GPZ / Substation
  | 'DIAMOND'       // Water Pumping / Treatment Station
  | 'TRIANGLE'      // LTE / TETRA Telecom Base Station
  | 'SQUARE_CROSS'  // Hospital / Dialysis / SOR
  | 'OCTAGON'       // District Heating / Shelter
  | 'CIRCLE_BOLT';  // Dedicated Local Backup Generator / Tank

export type ResourceKind = 'POWER' | 'WATER' | 'COMMS' | 'HEAT';

/**
 * Operational status ordered monotonically from healthiest to worst.
 * Pessimistic Safety-First CRDT always picks higher severity on unresolved
 * parallel conflicts until a dispatcher explicitly resolves the dispute.
 */
export type OperationalStatus = 'UP' | 'BACKUP' | 'CRITICAL' | 'DOWN';

export const STATUS_SEVERITY: Record<OperationalStatus, number> = {
  UP: 0,
  BACKUP: 1,
  CRITICAL: 2,
  DOWN: 3,
};

export type LogicGate = 'AND' | 'OR';

export type EdgeProvenance =
  | 'OSM_ZONAL_MODEL'     // OpenStreetMap / UKE public anchor + zonal proximity model
  | 'OPERATOR_GIS_CIM'    // On-premise municipal/utility GIS/CIM import (never sent to cloud)
  | 'FIELD_VERIFIED';     // Confirmed or overridden live by a field crew offline

/**
 * Defines one resource requirement for a node.
 * A node stays operational only if ALL entries in its `dependencies` array hold
 * (implicit top-level AND across required resource clauses):
 * - gate === 'OR':  survives as long as AT LEAST ONE `inputNodeIds` feeds it,
 *                   then runs on `localBufferMinutes` once the last input dies.
 * - gate === 'AND': requires ALL `inputNodeIds` to be alive; as soon as ANY
 *                   input fails, its `localBufferMinutes` countdown starts.
 */
export interface DependencyRule {
  readonly ruleId: string;
  readonly resource: ResourceKind;
  readonly gate: LogicGate;
  readonly inputNodeIds: readonly string[];
  /** Minutes this facility survives on internal UPS / water tank / battery once inputs fail. */
  readonly localBufferMinutes: number;
  readonly provenance: EdgeProvenance;
  readonly notes?: string;
}

export interface InfrastructureNode {
  /** Human-readable stable slug (e.g. 'szpital-praski-dializy'). */
  readonly id: string;
  /** Compact uint16 (1..65535) used in the 28-byte binary wire packet & 16-char radio code. */
  readonly numericId: number;
  readonly name: string;
  readonly shortLabel: string;
  readonly zone: ZoneId;
  readonly type: NodeType;
  readonly silhouette: NodeSilhouette;
  /** Real WGS84 coordinates in Warsaw (sourced from OpenStreetMap / UKE). */
  readonly lat: number;
  readonly lng: number;
  /** Estimated residents or patients directly affected when this node goes DOWN. */
  readonly peopleAffected: number;
  /** Priority weight (1..100) used by the BREAK CASCADE cut-set solver. */
  readonly criticalityWeight: number;
  /**
   * Physical realism guard:
   * - `false` on 110 kV GPZ substations (a trailer generator cannot power a 110 kV bus!)
   * - `true` on water booster pumps, LTE towers, hospitals, and shelters.
   */
  readonly canReceiveMobileGenerator: boolean;
  readonly canReceiveWaterTanker: boolean;
  readonly defaultStatus: OperationalStatus;
  readonly dependencies: readonly DependencyRule[];
}

export interface AdministrativeInstance {
  readonly instanceId: string;
  readonly name: string;
  readonly level: 'MCZK_CITY' | 'PCZK_COUNTY';
  readonly zones: readonly {
    readonly id: ZoneId;
    readonly name: string;
    readonly centerLat: number;
    readonly centerLng: number;
  }[];
  readonly topologyVersion: string;
  readonly lastUpdatedIso: string;
  readonly nodes: readonly InfrastructureNode[];
}
