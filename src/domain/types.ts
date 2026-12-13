export type LineSwitchId = "residential" | "branch" | "pump" | "workshop";

export type LineSwitchSet = Record<LineSwitchId, boolean>;

export type UpgradeId = "repair" | "inverter" | "battery";

export type RecoveryAction = UpgradeId | null;

export interface AssetSet {
  branchDamaged: boolean;
  inverterUpgraded: boolean;
  batteryExpanded: boolean;
  switches: LineSwitchSet;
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
}

export interface MissionConfig {
  id: string;
  name: string;
  totalShifts: number;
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
  nextState: GridState | null;
}
