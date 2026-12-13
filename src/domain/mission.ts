import type { GridState, MissionConfig, ShiftEvent } from "./types.ts";

export const MISSION_CONFIG: MissionConfig = {
  id: "after-storm",
  name: "После шторма",
  totalShifts: 2,
  initialState: {
    completedShifts: 0,
    fuel: 1.4,
    water: 3,
    metal: 6,
    components: 6,
    cable: 0,
    parts: 0,
    batteryCharge: 0.5,
    batteryCapacity: 1.5,
    comfort: 5,
    resilienceScore: 0,
    assets: {
      branchDamaged: true,
      inverterUpgraded: false,
      batteryExpanded: false,
      switches: {
        residential: true,
        branch: false,
        pump: true,
        workshop: true,
      },
    },
  },
  events: [
    {
      shiftNumber: 1,
      title: "Смена 1 · После шторма",
      weatherLabel: "Переменная облачность (солнце 1,5)",
      description:
        "Шторм оборвал ответвление к двум жилым блокам. Солнечная генерация даёт 1,5. Батарею можно держать в резерве или использовать до ±0,5.",
      solarBase: 1.5,
      waterDemand: 1.5,
    },
    {
      shiftNumber: 2,
      title: "Смена 2 · Затяжная пасмурная погода",
      weatherLabel: "Плотная облачность (солнце 0,5)",
      description:
        "Солнечная выработка падает до 0,5. Оцените остаток топлива, подключите восстановленные линии и удержите воду и комфорт до конца смены.",
      solarBase: 0.5,
      waterDemand: 1.5,
    },
  ],
  diesel: {
    baseEnergy: 2,
    energyPerLoad: 8,
    baseFuelCost: 0.2,
    fuelPerLoad: 0.8,
    maxLoad: 1,
    costQuadraticCenter: 0.7,
    costLinearCoefficient: 0.4,
    costWaveAmplitude: 0.03,
    costWaveFrequency: 6 * Math.PI,
    lipschitzBound: 1.2,
    minLipschitzBound: 1.2,
    searchTolerance: 0.05,
    maxSearchIterations: 20,
  },
  battery: {
    baseRateLimit: 0.5,
    expandedRateLimit: 0.8,
    expandedCapacityBonus: 1.0,
  },
  lagrange: {
    weights: [5, 4, 3],
    caps: [5, 4, 3],
    comfortMinResidentialEnergy: 3,
  },
  water: {
    pumpYieldPerEnergy: 0.6,
    villageConsumption: 1.5,
    minimumVictory: 1.5,
  },
  comfort: {
    maximum: 5,
    minimumOngoing: 2,
    minimumVictory: 3,
    gainWhenPowered: 1,
    lossWhenDisrupted: 1,
  },
  production: {
    cableObjectiveWeight: 5,
    partsObjectiveWeight: 4,
    cableMax: 1,
    metalPerCable: 2,
    metalPerPart: 1,
    componentsPerCable: 1,
    componentsPerPart: 2,
  },
  availableUpgrades: ["repair", "inverter", "battery"],
  upgrades: {
    repair: {
      id: "repair",
      name: "Ремонт ответвления",
      description: "Восстанавливает повреждённое ответвление к двум жилым блокам для включения в следующей смене.",
      cableCost: 1,
      partsCost: 0.5,
      reward: 4,
      solarBonus: 0,
      batteryCapacityBonus: 0,
    },
    inverter: {
      id: "inverter",
      name: "Улучшение инвертора",
      description: "Повышает отдачу солнечных панелей на +0,5 в следующей смене.",
      cableCost: 0.5,
      partsCost: 0.5,
      reward: 2,
      solarBonus: 0.5,
      batteryCapacityBonus: 0,
    },
    battery: {
      id: "battery",
      name: "Расширение батареи",
      description: "Увеличивает ёмкость накопителя на +1,0 и пропускную способность за смену до 0,8.",
      cableCost: 0.5,
      partsCost: 0.7,
      reward: 1,
      solarBonus: 0,
      batteryCapacityBonus: 1.0,
    },
  },
  numericTolerance: 1e-7,
} as const satisfies MissionConfig;

export function createInitialGridState(config: MissionConfig = MISSION_CONFIG): GridState {
  return {
    ...config.initialState,
    assets: {
      ...config.initialState.assets,
      switches: { ...config.initialState.assets.switches },
    },
  };
}

export function getShiftEvent(shiftIndex: number, config: MissionConfig = MISSION_CONFIG): ShiftEvent {
  return (
    config.events[shiftIndex] ??
    config.events[config.events.length - 1] ?? {
      shiftNumber: shiftIndex + 1,
      title: `Смена ${shiftIndex + 1}`,
      weatherLabel: "Штатный режим",
      description: "Плановая смена работы автономной сети.",
      solarBase: 0.5,
      waterDemand: config.water.villageConsumption,
    }
  );
}
