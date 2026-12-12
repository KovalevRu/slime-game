export type BuildingId = "greenhouse" | "waterPurifier" | "drill" | "workshop";

export type BuildingSet = Record<BuildingId, boolean>;

export interface ResourceInventory {
  food: number;
  water: number;
  ore: number;
  kits: number;
  fuel: number;
}

export interface ColonyState {
  /** Number of fully completed cycles. The initial state starts at zero. */
  completedCycles: number;
  resources: ResourceInventory;
  residents: number;
  stability: number;
  buildings: BuildingSet;
  developmentPoints: number;
}

export interface BuildingDefinition {
  name: string;
  kitCost: number;
  developmentPoints: number;
  foodCapacityBonus: number;
  kitCapacityBonus: number;
  waterRefillBonus: number;
  oreRefillBonus: number;
  minimumPowerLoad: number;
}

export interface ReactorModel {
  baseEnergy: number;
  energyPerReactorUnit: number;
  maxReactorUnit: number;
  costQuadraticCenter: number;
  costLinearCoefficient: number;
  costWaveAmplitude: number;
  costWaveFrequency: number;
  lipschitzBound: number;
  searchTolerance: number;
  maxSearchIterations: number;
}

export interface EnergyModel {
  utilityWeights: readonly [number, number, number];
  habitatMinimumEnergy: number;
}

export interface ProductionModel {
  foodObjectiveWeight: number;
  kitsObjectiveWeight: number;
  waterPerFood: number;
  waterPerKit: number;
  orePerFood: number;
  orePerKit: number;
  baseFoodCapacity: number;
  baseKitCapacity: number;
}

export interface StabilityModel {
  minimum: number;
  maximum: number;
  increaseWhenStable: number;
  decreaseWhenUnstable: number;
}

export interface MissionConfig {
  id: string;
  name: string;
  totalCycles: number;
  initialState: ColonyState;
  availableBuildings: readonly BuildingId[];
  buildings: Record<BuildingId, BuildingDefinition>;
  reactor: ReactorModel;
  energy: EnergyModel;
  production: ProductionModel;
  foodPerResidentPerCycle: number;
  baseWaterRefillPerCycle: number;
  baseOreRefillPerCycle: number;
  stability: StabilityModel;
  minimumVictoryDevelopment: number;
  numericTolerance: number;
}

export interface ReactorInterval {
  minimum: number;
  maximum: number;
  feasible: boolean;
}

export interface EnergyAllocation {
  farm: number;
  factory: number;
  habitat: number;
}

export interface ProductionPlan {
  food: number;
  kits: number;
}

export interface CycleActions {
  reactorUnit: number;
  energy: EnergyAllocation;
  production: ProductionPlan;
  construction: BuildingId | null;
}

export type MissionStatusKind = "ongoing" | "won" | "lost";

export type MissionEndReason =
  | "food-depleted"
  | "fuel-depleted"
  | "stability-too-low"
  | "reactor-infeasible"
  | "development-target-missed"
  | "development-target-reached";

export interface MissionStatus {
  kind: MissionStatusKind;
  reason: MissionEndReason | null;
}

export type ResourceId = keyof ResourceInventory;

export interface ResourceLedgerEntry {
  before: number;
  added: number;
  spent: number;
  after: number;
}

export interface ProductionConstraintResult {
  id: "water" | "ore" | "foodCapacity" | "kitCapacity";
  expression: string;
  used: number;
  available: number;
  satisfied: boolean;
}

export interface TurnResult {
  cycleNumber: number;
  sourceStateKey: string;
  canApply: boolean;
  errors: string[];
  status: MissionStatus;
  reactorInterval: ReactorInterval;
  energyProduced: number;
  energyAllocated: number;
  productionConstraints: ProductionConstraintResult[];
  resourceLedger: Record<ResourceId, ResourceLedgerEntry> | null;
  stabilityBefore: number;
  stabilityChange: number;
  stabilityAfter: number;
  construction: BuildingId | null;
  developmentPointsGained: number;
  nextState: ColonyState | null;
}
