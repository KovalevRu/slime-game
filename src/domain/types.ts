export type LineSwitchId = "residential" | "branch" | "pump" | "workshop";

export type LineSwitchSet = Record<LineSwitchId, boolean>;

export type UpgradeId = "repair" | "inverter" | "battery" | "greenhouse" | "purifier";

export type MissionProfileId = "endurance" | "campaign-4" | "drought-4" | "after-storm";

export type RecoveryAction = UpgradeId | null;

export interface AssetSet {
  branchDamaged: boolean;
  inverterUpgraded: boolean;
  batteryExpanded: boolean;
  greenhouseBuilt: boolean;
  purifierBuilt: boolean;
  dieselDamaged: boolean;
  batteryDamaged: boolean;
  pumpDamaged: boolean;
  workshopDamaged: boolean;
  residentialDamaged: boolean;
  substationDamaged: boolean;
  switches: LineSwitchSet;
}

export type RepairableAssetKey =
  | "batteryDamaged"
  | "pumpDamaged"
  | "workshopDamaged"
  | "residentialDamaged"
  | "substationDamaged";

export interface ResidentCasualty {
  id: string;
  name: string;
  cause: string;
  shiftNumber: number;
}

export interface GridState {
  completedShifts: number;
  fuel: number;
  water: number;
  metal: number;
  components: number;
  cable: number;
  parts: number;
  batteryCharge: number;
  batteryCapacity: number;
  comfort: number;
  resilienceScore: number;
  assets: AssetSet;
  casualties: readonly ResidentCasualty[];
}

export interface ShiftEvent {
  shiftNumber: number;
  title: string;
  weatherLabel: string;
  description: string;
  solarBase: number;
  waterDemand: number;
}

export interface DieselModel {
  baseEnergy: number;
  energyPerLoad: number;
  baseFuelCost: number;
  fuelPerLoad: number;
  maxLoad: number;
  costQuadraticCenter: number;
  costLinearCoefficient: number;
  costWaveAmplitude: number;
  costWaveFrequency: number;
  lipschitzBound: number;
  minLipschitzBound: number;
  searchTolerance: number;
  maxSearchIterations: number;
}

export interface BatteryModel {
  baseRateLimit: number;
  expandedRateLimit: number;
  expandedCapacityBonus: number;
}

export interface LagrangeModel {
  weights: readonly [number, number, number];
  caps: readonly [number, number, number];
  comfortMinResidentialEnergy: number;
}

export interface WaterModel {
  pumpYieldPerEnergy: number;
  villageConsumption: number;
  minimumVictory: number;
  storageCapacity?: number;
}

export interface ComfortModel {
  maximum: number;
  minimumOngoing: number;
  minimumVictory: number;
  gainWhenPowered: number;
  lossWhenDisrupted: number;
}

export interface ProductionModel {
  cableObjectiveWeight: number;
  partsObjectiveWeight: number;
  cableMax: number;
  metalPerCable: number;
  metalPerPart: number;
  componentsPerCable: number;
  componentsPerPart: number;
}

export interface UpgradeDefinition {
  id: UpgradeId;
  name: string;
  description: string;
  cableCost: number;
  partsCost: number;
  reward: number;
  solarBonus: number;
  batteryCapacityBonus: number;
  waterBonus: number;
  pumpYieldBonus: number;
  workshopCapBonus: number;
  cableMaxBonus: number;
}

export interface MissionConfig {
  id: string;
  name: string;
  subtitle?: string;
  totalShifts: number | null;
  endurance?: { seed: number; shiftIndex: number };
  initialState: GridState;
  events: readonly ShiftEvent[];
  diesel: DieselModel;
  battery: BatteryModel;
  lagrange: LagrangeModel;
  water: WaterModel;
  comfort: ComfortModel;
  production: ProductionModel;
  availableUpgrades: readonly UpgradeId[];
  upgrades: Record<UpgradeId, UpgradeDefinition>;
  numericTolerance: number;
}

export interface DieselInterval {
  minimum: number;
  maximum: number;
  feasible: boolean;
}

export interface EnergyAllocation {
  residential: number;
  pump: number;
  workshop: number;
}

export interface ProductionPlan {
  cable: number;
  parts: number;
}

export interface ShiftDecisions {
  dieselLoad: number;
  batteryDelta: number;
  switches: LineSwitchSet;
  energy: EnergyAllocation;
  production: ProductionPlan;
  recoveryAction: RecoveryAction;
}

export type MissionStatusKind = "ongoing" | "won" | "lost";

export type MissionEndReason =
  | "water-depleted"
  | "water-below-target"
  | "comfort-too-low"
  | "comfort-below-target"
  | "fuel-depleted"
  | "diesel-infeasible"
  | "branch-still-damaged"
  | "branch-disconnected"
  | "resident-fatalities"
  | "diesel-destroyed"
  | "grid-catastrophe"
  | "mission-succeeded";

export interface MissionStatus {
  kind: MissionStatusKind;
  reason: MissionEndReason | null;
}

export type LedgerResourceId =
  | "fuel"
  | "water"
  | "metal"
  | "components"
  | "cable"
  | "parts"
  | "batteryCharge";

export interface ResourceLedgerEntry {
  before: number;
  added: number;
  spent: number;
  after: number;
}

export interface ProductionConstraintResult {
  id: "cableCap" | "workshopEnergy" | "metal" | "components";
  expression: string;
  used: number;
  available: number;
  satisfied: boolean;
}

export interface AlgorithmStepAudit {
  station: "diesel" | "lagrange" | "simplex" | "dp";
  stepLabel: string;
  playerInput: string;
  expectedLogic: string;
  severity: "ok" | "suboptimal" | "error";
  impactSummary: string;
}

export interface SimulationTimelineEvent {
  progress: number;
  severity: "info" | "warn" | "accident" | "fatal";
  zoneId: string;
  title: string;
  detail: string;
  residentId?: string;
}

export interface StationEfficiencyScore {
  station: "diesel" | "lagrange" | "simplex" | "dp";
  efficiency: number;
  threshold: number;
  passed: boolean;
  playerMetric: string;
  optimalMetric: string;
  deficitSummary: string;
}

export interface ShiftEfficiencyEvaluation {
  overallEfficiency: number;
  survivalThreshold: number;
  survivedThreshold: boolean;
  stations: readonly StationEfficiencyScore[];
}

export interface ReferenceShiftOptima {
  dieselOptimalX: number;
  dieselOptimalCost: number;
  dieselOptimalEnergy: number;
  lagrangeOptimalUtility: number;
  lagrangeOptimalAllocation: EnergyAllocation;
  simplexOptimalValue: number;
  simplexOptimalPlan: ProductionPlan;
  dpOptimalValue: number | null;
  dpOptimalAction: RecoveryAction;
}

export interface ShiftResult {
  shiftNumber: number;
  sourceStateKey: string;
  canApply: boolean;
  errors: string[];
  warnings: string[];
  status: MissionStatus;
  dieselInterval: DieselInterval;
  dieselEnergy: number;
  solarEnergy: number;
  batteryDelta: number;
  batteryRateLimit: number;
  energyBudget: number;
  energyAllocated: number;
  energyCaps: EnergyAllocation;
  productionConstraints: ProductionConstraintResult[];
  waterAdded: number;
  waterConsumed: number;
  comfortBefore: number;
  comfortChange: number;
  comfortAfter: number;
  resourceLedger: Record<LedgerResourceId, ResourceLedgerEntry> | null;
  recoveryAction: RecoveryAction;
  resilienceGained: number;
  causalNotes: string[];
  accidents: string[];
  damagedEquipment: string[];
  casualtiesInShift: Array<{ id: string; name: string; cause: string }>;
  timeline: SimulationTimelineEvent[];
  evaluation?: ShiftEfficiencyEvaluation;
  nextState: GridState | null;
}
