import { MISSION_CONFIG } from "./mission.ts";
import {
  cloneColonyState,
  getMissionStatus,
  getReactorInterval,
  getStateKey,
} from "./model.ts";
import type {
  BuildingId,
  ColonyState,
  CycleActions,
  MissionConfig,
  MissionStatus,
  ProductionConstraintResult,
  ResourceId,
  ResourceLedgerEntry,
  TurnResult,
} from "./types.ts";

function finite(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

function isWithin(value: number, minimum: number, maximum: number, tolerance: number): boolean {
  return value >= minimum - tolerance && value <= maximum + tolerance;
}

function countBuilding(state: ColonyState, id: BuildingId): number {
  return state.buildings[id] ? 1 : 0;
}

function invalidResult(
  state: ColonyState,
  config: MissionConfig,
  actions: CycleActions,
  errors: string[],
  energyProduced = 0,
  energyAllocated = actions.energy.farm + actions.energy.factory + actions.energy.habitat,
  productionConstraints: ProductionConstraintResult[] = [],
): TurnResult {
  return {
    cycleNumber: state.completedCycles + 1,
    sourceStateKey: getStateKey(state),
    canApply: false,
    errors,
    status: getMissionStatus(state, config),
    reactorInterval: getReactorInterval(state, config),
    energyProduced,
    energyAllocated,
    productionConstraints,
    resourceLedger: null,
    stabilityBefore: state.stability,
    stabilityChange: 0,
    stabilityAfter: state.stability,
    construction: actions.construction,
    developmentPointsGained: 0,
    nextState: null,
  };
}

function productionChecks(
  state: ColonyState,
  actions: CycleActions,
  config: MissionConfig,
): ProductionConstraintResult[] {
  const { production, numericTolerance } = config;
  const { food, kits } = actions.production;
  const limits = {
    water: state.resources.water,
    ore: state.resources.ore,
    foodCapacity:
      production.baseFoodCapacity +
      actions.energy.farm +
      countBuilding(state, "greenhouse") * config.buildings.greenhouse.foodCapacityBonus,
    kitCapacity:
      production.baseKitCapacity +
      actions.energy.factory +
      countBuilding(state, "workshop") * config.buildings.workshop.kitCapacityBonus,
  };
  const used = {
    water: production.waterPerFood * food + production.waterPerKit * kits,
    ore: production.orePerFood * food + production.orePerKit * kits,
    foodCapacity: food,
    kitCapacity: kits,
  };
  const expressions = {
    water: `${production.waterPerFood}f + ${production.waterPerKit}k ≤ W`,
    ore: `${production.orePerFood}f + ${production.orePerKit}k ≤ O`,
    foodCapacity: `f ≤ ${production.baseFoodCapacity} + e_f + greenhouse bonus`,
    kitCapacity: `k ≤ ${production.baseKitCapacity} + e_m + workshop bonus`,
  };

  return (Object.keys(used) as ProductionConstraintResult["id"][]).map((id) => ({
    id,
    expression: expressions[id],
    used: used[id],
    available: limits[id],
    satisfied: finite(used[id], limits[id]) && used[id] <= limits[id] + numericTolerance,
  }));
}

export function previewTransition(
  state: ColonyState,
  actions: CycleActions,
  config: MissionConfig = MISSION_CONFIG,
): TurnResult {
  const errors: string[] = [];
  const currentStatus = getMissionStatus(state, config);
  const reactorInterval = getReactorInterval(state, config);
  const { reactor, numericTolerance, production, buildings } = config;

  if (currentStatus.kind !== "ongoing") {
    errors.push("Миссия уже завершена; новый цикл нельзя рассчитать.");
  }

  if (!reactorInterval.feasible) {
    errors.push("Топлива недостаточно для минимальной мощности реактора.");
  }

  if (!finite(actions.reactorUnit)) {
    errors.push("Режим реактора должен быть конечным числом.");
  } else if (!isWithin(actions.reactorUnit, reactorInterval.minimum, reactorInterval.maximum, numericTolerance)) {
    errors.push(
      `Режим реактора должен находиться в интервале [${reactorInterval.minimum}, ${reactorInterval.maximum}].`,
    );
  }

  const energyProduced = finite(actions.reactorUnit)
    ? reactor.baseEnergy + reactor.energyPerReactorUnit * actions.reactorUnit
    : 0;
  const energyValues = [actions.energy.farm, actions.energy.factory, actions.energy.habitat];
  const energyAllocated = energyValues.reduce((sum, value) => sum + value, 0);

  if (!finite(...energyValues) || energyValues.some((value) => value < -numericTolerance)) {
    errors.push("Распределение энергии должно содержать конечные неотрицательные значения.");
  } else if (Math.abs(energyAllocated - energyProduced) > numericTolerance) {
    errors.push(`Сумма распределённой энергии (${energyAllocated}) должна равняться выработке (${energyProduced}).`);
  }

  const { food, kits } = actions.production;
  if (!finite(food, kits) || food < -numericTolerance || kits < -numericTolerance) {
    errors.push("План производства должен содержать конечные неотрицательные значения.");
  }

  const constraints = productionChecks(state, actions, config);
  for (const constraint of constraints) {
    if (!constraint.satisfied) {
      errors.push(`Нарушено ограничение производства: ${constraint.expression} (${constraint.used} > ${constraint.available}).`);
    }
  }

  let kitCredit = 0;
  let constructionCost = 0;
  let developmentPointsGained = 0;

  if (finite(kits) && kits >= -numericTolerance) {
    kitCredit = Math.floor(kits + numericTolerance);
  }

  if (actions.construction !== null) {
    if (!config.availableBuildings.includes(actions.construction)) {
      errors.push("Выбранная постройка недоступна в этой миссии.");
    } else if (state.buildings[actions.construction]) {
      errors.push(`Постройка «${buildings[actions.construction].name}» уже завершена.`);
    } else {
      constructionCost = buildings[actions.construction].kitCost;
      developmentPointsGained = buildings[actions.construction].developmentPoints;
      if (state.resources.kits + kitCredit < constructionCost) {
        errors.push(
          `Недостаточно стройкомплектов: доступно ${state.resources.kits + kitCredit}, требуется ${constructionCost}.`,
        );
      }
    }
  }

  if (errors.length > 0) {
    return invalidResult(state, config, actions, errors, energyProduced, energyAllocated, constraints);
  }

  const nextBuildings = { ...state.buildings };
  if (actions.construction !== null) nextBuildings[actions.construction] = true;

  const waterRefill =
    config.baseWaterRefillPerCycle +
    (Object.keys(buildings) as BuildingId[]).reduce(
      (sum, id) => sum + (nextBuildings[id] ? buildings[id].waterRefillBonus : 0),
      0,
    );
  const oreRefill =
    config.baseOreRefillPerCycle +
    (Object.keys(buildings) as BuildingId[]).reduce(
      (sum, id) => sum + (nextBuildings[id] ? buildings[id].oreRefillBonus : 0),
      0,
    );
  const foodConsumed = state.residents * config.foodPerResidentPerCycle;
  const foodProduced = Math.max(0, food);
  const kitsProduced = Math.max(0, kits);
  const waterSpent = production.waterPerFood * foodProduced + production.waterPerKit * kitsProduced;
  const oreSpent = production.orePerFood * foodProduced + production.orePerKit * kitsProduced;
  const fuelSpent = actions.reactorUnit;
  const kitSpent = actions.construction === null ? 0 : constructionCost;
  const foodAfter = state.resources.food + foodProduced - foodConsumed;
  const waterAfter = state.resources.water - waterSpent + waterRefill;
  const oreAfter = state.resources.ore - oreSpent + oreRefill;
  const kitsAfter = state.resources.kits + kitCredit - kitSpent;
  const fuelAfter = state.resources.fuel - fuelSpent;
  const habitatSupported = actions.energy.habitat + numericTolerance >= config.energy.habitatMinimumEnergy;
  const foodSupported = foodAfter >= 0;
  const stabilityChange = habitatSupported && foodSupported
    ? config.stability.increaseWhenStable
    : -config.stability.decreaseWhenUnstable;
  const stabilityAfter = Math.min(
    config.stability.maximum,
    Math.max(config.stability.minimum - config.stability.decreaseWhenUnstable, state.stability + stabilityChange),
  );
  const nextState: ColonyState = {
    completedCycles: state.completedCycles + 1,
    resources: {
      food: foodAfter,
      water: waterAfter,
      ore: oreAfter,
      kits: kitsAfter,
      fuel: fuelAfter,
    },
    residents: state.residents,
    stability: stabilityAfter,
    buildings: nextBuildings,
    developmentPoints: state.developmentPoints + developmentPointsGained,
  };
  const ledger: Record<ResourceId, ResourceLedgerEntry> = {
    food: { before: state.resources.food, added: foodProduced, spent: foodConsumed, after: foodAfter },
    water: { before: state.resources.water, added: waterRefill, spent: waterSpent, after: waterAfter },
    ore: { before: state.resources.ore, added: oreRefill, spent: oreSpent, after: oreAfter },
    kits: { before: state.resources.kits, added: kitCredit, spent: kitSpent, after: kitsAfter },
    fuel: { before: state.resources.fuel, added: 0, spent: fuelSpent, after: fuelAfter },
  };

  return {
    cycleNumber: state.completedCycles + 1,
    sourceStateKey: getStateKey(state),
    canApply: true,
    errors: [],
    status: getMissionStatus(nextState, config),
    reactorInterval,
    energyProduced,
    energyAllocated,
    productionConstraints: constraints,
    resourceLedger: ledger,
    stabilityBefore: state.stability,
    stabilityChange,
    stabilityAfter,
    construction: actions.construction,
    developmentPointsGained,
    nextState,
  };
}

export function simulateTurn(
  state: ColonyState,
  actions: CycleActions,
  config: MissionConfig = MISSION_CONFIG,
): TurnResult {
  return previewTransition(state, actions, config);
}

/** Commits a previously previewed cycle only if it still belongs to this state. */
export function applyTurn(
  currentState: ColonyState,
  result: TurnResult,
): ColonyState {
  if (!result.canApply || result.nextState === null) {
    throw new Error("Нельзя применить цикл: расчёт некорректен или нарушает ограничения.");
  }

  if (getStateKey(currentState) !== result.sourceStateKey) {
    throw new Error("Состояние колонии изменилось после предпросмотра; пересчитайте цикл.");
  }

  return cloneColonyState(result.nextState);
}

export function getCycleActionSummary(actions: CycleActions): string {
  return actions.construction === null ? "Отложить строительство" : `Построить: ${actions.construction}`;
}

export function getStatusLabel(status: MissionStatus): string {
  if (status.kind === "ongoing") return "Миссия продолжается";
  if (status.reason === "development-target-reached") return "Цель миссии достигнута";
  return "Миссия завершена неудачей";
}
