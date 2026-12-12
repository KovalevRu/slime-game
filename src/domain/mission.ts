import type { BuildingId, ColonyState, MissionConfig } from "./types.ts";

const emptyBuildings: Record<BuildingId, boolean> = {
  greenhouse: false,
  waterPurifier: false,
  drill: false,
  workshop: false,
};

export const MISSION_CONFIG = {
  id: "first-two-cycles",
  name: "Первый рубеж",
  totalCycles: 2,
  initialState: {
    completedCycles: 0,
    resources: {
      food: 6,
      water: 18,
      ore: 18,
      kits: 1,
      fuel: 1.5,
    },
    residents: 2,
    stability: 6,
    buildings: emptyBuildings,
    developmentPoints: 0,
  },
  // Keep the accepted reference route as the stable tie-break order in DP.
  availableBuildings: ["waterPurifier", "greenhouse", "workshop"],
  buildings: {
    greenhouse: {
      name: "Теплица",
      kitCost: 3,
      developmentPoints: 4,
      foodCapacityBonus: 2,
      kitCapacityBonus: 0,
      waterRefillBonus: 0,
      oreRefillBonus: 0,
      minimumPowerLoad: 1,
    },
    waterPurifier: {
      name: "Водоочиститель",
      kitCost: 2,
      developmentPoints: 3,
      foodCapacityBonus: 0,
      kitCapacityBonus: 0,
      waterRefillBonus: 2,
      oreRefillBonus: 0,
      minimumPowerLoad: 1,
    },
    drill: {
      name: "Буровая",
      kitCost: 4,
      developmentPoints: 4,
      foodCapacityBonus: 0,
      kitCapacityBonus: 0,
      waterRefillBonus: 0,
      oreRefillBonus: 2,
      minimumPowerLoad: 1,
    },
    workshop: {
      name: "Мастерская",
      kitCost: 3,
      developmentPoints: 3,
      foodCapacityBonus: 0,
      kitCapacityBonus: 2,
      waterRefillBonus: 0,
      oreRefillBonus: 0,
      minimumPowerLoad: 1,
    },
  },
  reactor: {
    baseEnergy: 2,
    energyPerReactorUnit: 8,
    maxReactorUnit: 1,
    costQuadraticCenter: 0.7,
    costLinearCoefficient: 0.4,
    costWaveAmplitude: 0.03,
    costWaveFrequency: 6 * Math.PI,
    lipschitzBound: 1.6,
    searchTolerance: 0.01,
    maxSearchIterations: 50,
  },
  energy: {
    utilityWeights: [5, 4, 3],
    habitatMinimumEnergy: 1,
  },
  production: {
    foodObjectiveWeight: 5,
    kitsObjectiveWeight: 4,
    waterPerFood: 2,
    waterPerKit: 1,
    orePerFood: 1,
    orePerKit: 2,
    baseFoodCapacity: 2,
    baseKitCapacity: 1,
  },
  foodPerResidentPerCycle: 1,
  baseWaterRefillPerCycle: 2,
  baseOreRefillPerCycle: 2,
  stability: {
    minimum: 4,
    maximum: 10,
    increaseWhenStable: 1,
    decreaseWhenUnstable: 2,
  },
  minimumVictoryDevelopment: 7,
  numericTolerance: 1e-9,
} as const satisfies MissionConfig;

export function createInitialState(config: MissionConfig = MISSION_CONFIG): ColonyState {
  return {
    ...config.initialState,
    resources: { ...config.initialState.resources },
    buildings: { ...config.initialState.buildings },
  };
}
