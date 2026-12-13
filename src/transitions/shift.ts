import { MISSION_CONFIG, getShiftEvent } from "../domain/mission.ts";
import {
  cloneGridState,
  getBatteryDeltaBounds,
  getBatteryRateLimit,
  getDieselInterval,
  getEnergyCaps,
  getMissionStatus,
  getSolarEnergy,
  getStateKey,
} from "../domain/model.ts";
import type {
  EnergyAllocation,
  GridState,
  LedgerResourceId,
  MissionConfig,
  MissionStatus,
  ProductionConstraintResult,
  ResourceLedgerEntry,
  ShiftDecisions,
  ShiftResult,
} from "../domain/types.ts";

function finite(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

function isWithin(value: number, minimum: number, maximum: number, tolerance: number): boolean {
  return value >= minimum - tolerance && value <= maximum + tolerance;
}

function invalidResult(
  state: GridState,
  config: MissionConfig,
  decisions: ShiftDecisions,
  errors: string[],
  warnings: string[] = [],
  dieselEnergy = 0,
  solarEnergy = getSolarEnergy(state, config),
  energyBudget = 0,
  energyAllocated = decisions.energy.residential + decisions.energy.pump + decisions.energy.workshop,
  energyCaps = getEnergyCaps(decisions.switches, config),
  productionConstraints: ProductionConstraintResult[] = [],
): ShiftResult {
  return {
    shiftNumber: state.completedShifts + 1,
    sourceStateKey: getStateKey(state),
    canApply: false,
    errors,
    warnings,
    status: getMissionStatus(state, config),
    dieselInterval: getDieselInterval(state, config),
    dieselEnergy,
    solarEnergy,
    batteryDelta: decisions.batteryDelta,
    batteryRateLimit: getBatteryRateLimit(state, config),
    energyBudget,
    energyAllocated,
    energyCaps,
    productionConstraints,
    waterAdded: 0,
    waterConsumed: getShiftEvent(state.completedShifts, config).waterDemand,
    comfortBefore: state.comfort,
    comfortChange: 0,
    comfortAfter: state.comfort,
    resourceLedger: null,
    recoveryAction: decisions.recoveryAction,
    resilienceGained: 0,
    causalNotes: [],
    nextState: null,
  };
}

export function getProductionConstraints(
  state: GridState,
  workshopEnergy: number,
  cable: number,
  parts: number,
  config: MissionConfig = MISSION_CONFIG,
): ProductionConstraintResult[] {
  const { production, numericTolerance } = config;
  const limits = {
    cableCap: production.cableMax,
    workshopEnergy: Math.max(0, workshopEnergy),
    metal: state.metal,
    components: state.components,
  };
  const used = {
    cableCap: cable,
    workshopEnergy: cable + parts,
    metal: production.metalPerCable * cable + production.metalPerPart * parts,
    components: production.componentsPerCable * cable + production.componentsPerPart * parts,
  };
  const expressions = {
    cableCap: `c ≤ ${production.cableMax}`,
    workshopEnergy: `c + p ≤ m (${workshopEnergy.toFixed(3)})`,
    metal: `${production.metalPerCable}c + p ≤ металл (${state.metal.toFixed(2)})`,
    components: `c + ${production.componentsPerPart}p ≤ компоненты (${state.components.toFixed(2)})`,
  };

  return (Object.keys(used) as ProductionConstraintResult["id"][]).map((id) => ({
    id,
    expression: expressions[id],
    used: used[id],
    available: limits[id],
    satisfied: finite(used[id], limits[id]) && used[id] <= limits[id] + numericTolerance,
  }));
}

export function previewShift(
  state: GridState,
  decisions: ShiftDecisions,
  config: MissionConfig = MISSION_CONFIG,
): ShiftResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const tol = config.numericTolerance;
  const currentStatus = getMissionStatus(state, config);
  const dieselInterval = getDieselInterval(state, config);
  const event = getShiftEvent(state.completedShifts, config);

  if (currentStatus.kind !== "ongoing") {
    errors.push("Миссия уже завершена; следующая смена невозможна.");
  }

  if (!dieselInterval.feasible) {
    errors.push("Топлива недостаточно даже для минимального запуска дизель-генератора.");
  }

  if (!finite(decisions.dieselLoad)) {
    errors.push("Нагрузка дизель-генератора x должна быть конечным числом.");
  } else if (!isWithin(decisions.dieselLoad, dieselInterval.minimum, dieselInterval.maximum, tol)) {
    errors.push(
      `Нагрузка дизеля x=${decisions.dieselLoad.toFixed(4)} выходит за допустимый диапазон [${dieselInterval.minimum.toFixed(3)}, ${dieselInterval.maximum.toFixed(4)}].`,
    );
  }

  if (state.assets.branchDamaged && decisions.switches.branch) {
    errors.push("Повреждённое ответвление к двум жилым блокам нельзя включить до ремонта.");
  }

  const batteryBounds = getBatteryDeltaBounds(state, config);
  const batteryRateLimit = getBatteryRateLimit(state, config);
  if (!finite(decisions.batteryDelta)) {
    errors.push("Режим батареи ΔB должен быть конечным числом.");
  } else if (!isWithin(decisions.batteryDelta, batteryBounds.minDelta, batteryBounds.maxDelta, tol)) {
    errors.push(
      `Изменение заряда батареи ΔB должно быть в пределах [${batteryBounds.minDelta.toFixed(2)}, +${batteryBounds.maxDelta.toFixed(2)}].`,
    );
  }

  const dieselEnergy = finite(decisions.dieselLoad)
    ? config.diesel.baseEnergy + config.diesel.energyPerLoad * decisions.dieselLoad
    : 0;
  const solarEnergy = getSolarEnergy(state, config);
  const energyBudget = dieselEnergy + solarEnergy - decisions.batteryDelta;

  if (!finite(energyBudget) || energyBudget < -tol) {
    errors.push("Бюджет доступной энергии не может быть отрицательным (нельзя зарядить батарею больше выработки).");
  }

  const energyCaps = getEnergyCaps(decisions.switches, config);
  const energyAllocated = decisions.energy.residential + decisions.energy.pump + decisions.energy.workshop;
  const allocationPairs: Array<[keyof EnergyAllocation, string]> = [
    ["residential", "Жилой сектор"],
    ["pump", "Водяная станция"],
    ["workshop", "Мастерская"],
  ];

  for (const [key, label] of allocationPairs) {
    const val = decisions.energy[key];
    const cap = energyCaps[key];
    if (!finite(val) || val < -tol) {
      errors.push(`${label}: выделенная энергия должна быть конечным неотрицательным числом.`);
    } else if (val > cap + tol) {
      errors.push(
        cap <= tol
          ? `${label}: линия отключена, нельзя подавать энергию (${val.toFixed(2)} > 0).`
          : `${label}: превышен предел потребления (${val.toFixed(2)} > ${cap}).`,
      );
    }
  }

  const maxUsefulEnergy = energyCaps.residential + energyCaps.pump + energyCaps.workshop;
  const effectiveMaxBudget = Math.min(Math.max(0, energyBudget), maxUsefulEnergy);
  if (finite(energyAllocated) && energyAllocated > Math.max(0, energyBudget) + tol) {
    errors.push(
      `Сумма распределённой энергии (${energyAllocated.toFixed(3)}) превышает бюджет (${energyBudget.toFixed(3)}).`,
    );
  } else if (finite(energyAllocated) && energyAllocated + 0.02 < effectiveMaxBudget) {
    warnings.push(
      `Часть доступного бюджета энергии не использована (${energyAllocated.toFixed(2)} из ${effectiveMaxBudget.toFixed(2)}).`,
    );
  }

  const { cable, parts } = decisions.production;
  if (!finite(cable, parts) || cable < -tol || parts < -tol) {
    errors.push("План выпуска мастерской должен содержать конечные неотрицательные значения.");
  }

  const productionConstraints = getProductionConstraints(
    state,
    decisions.switches.workshop ? decisions.energy.workshop : 0,
    cable,
    parts,
    config,
  );
  for (const item of productionConstraints) {
    if (!item.satisfied) {
      errors.push(`Нарушено ограничение мастерской: ${item.expression} (${item.used.toFixed(3)} > ${item.available.toFixed(3)}).`);
    }
  }

  const cableProduced = Math.max(0, cable);
  const partsProduced = Math.max(0, parts);
  const cableBeforeRecovery = state.cable + cableProduced;
  const partsBeforeRecovery = state.parts + partsProduced;

  let cableSpent = 0;
  let partsSpent = 0;
  let resilienceGained = 0;
  const action = decisions.recoveryAction;

  if (action !== null) {
    const def = config.upgrades[action];
    if (action === "repair" && !state.assets.branchDamaged) {
      errors.push("Ответвление к жилым блокам уже исправлено.");
    } else if (action === "inverter" && state.assets.inverterUpgraded) {
      errors.push("Инвертор солнечных панелей уже улучшен.");
    } else if (action === "battery" && state.assets.batteryExpanded) {
      errors.push("Аккумуляторный блок уже расширен.");
    } else {
      cableSpent = def.cableCost;
      partsSpent = def.partsCost;
      resilienceGained = def.reward;
      if (cableBeforeRecovery + tol < cableSpent || partsBeforeRecovery + tol < partsSpent) {
        errors.push(
          `Недостаточно материалов для «${def.name}»: доступно кабель ${cableBeforeRecovery.toFixed(2)}, запчасти ${partsBeforeRecovery.toFixed(2)}; нужно ${cableSpent} и ${partsSpent}.`,
        );
      }
    }
  }

  if (errors.length > 0) {
    return invalidResult(
      state,
      config,
      decisions,
      errors,
      warnings,
      dieselEnergy,
      solarEnergy,
      Math.max(0, energyBudget),
      energyAllocated,
      energyCaps,
      productionConstraints,
    );
  }

  const fuelSpent = config.diesel.baseFuelCost + config.diesel.fuelPerLoad * decisions.dieselLoad;
  const fuelAfter = Math.max(0, state.fuel - fuelSpent);
  const waterAdded = config.water.pumpYieldPerEnergy * (decisions.switches.pump ? decisions.energy.pump : 0);
  const waterConsumed = event.waterDemand;
  const waterAfter = state.water + waterAdded - waterConsumed;
  const metalSpent = config.production.metalPerCable * cableProduced + config.production.metalPerPart * partsProduced;
  const componentsSpent =
    config.production.componentsPerCable * cableProduced + config.production.componentsPerPart * partsProduced;
  const metalAfter = Math.max(0, state.metal - metalSpent);
  const componentsAfter = Math.max(0, state.components - componentsSpent);
  const cableAfter = Math.max(0, cableBeforeRecovery - cableSpent);
  const partsAfter = Math.max(0, partsBeforeRecovery - partsSpent);

  const batteryCapacityAfter =
    state.batteryCapacity + (action === "battery" ? config.upgrades.battery.batteryCapacityBonus : 0);
  const batteryChargeAfter = Math.min(
    batteryCapacityAfter,
    Math.max(0, state.batteryCharge + decisions.batteryDelta),
  );

  const residentialServed =
    !state.assets.branchDamaged &&
    decisions.switches.residential &&
    decisions.switches.branch &&
    decisions.energy.residential + tol >= config.lagrange.comfortMinResidentialEnergy;

  const comfortChange = residentialServed
    ? config.comfort.gainWhenPowered
    : -config.comfort.lossWhenDisrupted;
  const comfortAfter = Math.min(
    config.comfort.maximum,
    Math.max(0, state.comfort + comfortChange),
  );

  const repairedThisShift = action === "repair";
  const branchDamagedAfter = repairedThisShift ? false : state.assets.branchDamaged;
  const switchesAfter = {
    ...decisions.switches,
    branch: repairedThisShift && state.completedShifts + 1 >= config.totalShifts ? true : decisions.switches.branch,
  };

  if (!state.assets.branchDamaged && !decisions.switches.branch) {
    warnings.push("Ответвление исправно, но выключатель разомкнут — два жилых блока не получают питание.");
  }
  if (decisions.switches.residential && decisions.energy.residential + tol < config.lagrange.comfortMinResidentialEnergy) {
    warnings.push(`На дома подано ${decisions.energy.residential.toFixed(2)} (< ${config.lagrange.comfortMinResidentialEnergy}): комфорт снизится.`);
  }
  if (waterAfter < config.water.minimumVictory) {
    warnings.push(`Запас воды после смены (${waterAfter.toFixed(2)}) ниже целевого порога ${config.water.minimumVictory}.`);
  }

  const nextState: GridState = {
    completedShifts: state.completedShifts + 1,
    fuel: fuelAfter,
    water: waterAfter,
    metal: metalAfter,
    components: componentsAfter,
    cable: cableAfter,
    parts: partsAfter,
    batteryCharge: batteryChargeAfter,
    batteryCapacity: batteryCapacityAfter,
    comfort: comfortAfter,
    resilienceScore: state.resilienceScore + resilienceGained,
    assets: {
      branchDamaged: branchDamagedAfter,
      inverterUpgraded: state.assets.inverterUpgraded || action === "inverter",
      batteryExpanded: state.assets.batteryExpanded || action === "battery",
      switches: switchesAfter,
    },
  };

  const causalNotes: string[] = [
    `Дизель x=${decisions.dieselLoad.toFixed(3)} дал ${dieselEnergy.toFixed(2)} энергии и израсходовал ${fuelSpent.toFixed(3)} топлива (остаток ${fuelAfter.toFixed(3)}).`,
    `Солнце (${solarEnergy.toFixed(2)}) и батарея (${decisions.batteryDelta === 0 ? "в резерве" : decisions.batteryDelta > 0 ? `заряд +${decisions.batteryDelta.toFixed(2)}` : `разряд ${decisions.batteryDelta.toFixed(2)}`}) сформировали бюджет ${energyBudget.toFixed(2)}.`,
    `Насос (w=${decisions.energy.pump.toFixed(2)}) добавил ${waterAdded.toFixed(2)} воды при расходе ${waterConsumed.toFixed(2)} → ${waterAfter.toFixed(2)}.`,
    `Мастерская (m=${decisions.energy.workshop.toFixed(2)}) выпустила кабель ${cableProduced.toFixed(2)} и запчасти ${partsProduced.toFixed(2)}.`,
    action
      ? `План DP: «${config.upgrades[action].name}»${repairedThisShift ? " — ответвление восстановлено для включения" : ""}.`
      : "План DP: ожидание без затрат материалов.",
  ];

  const ledger: Record<LedgerResourceId, ResourceLedgerEntry> = {
    fuel: { before: state.fuel, added: 0, spent: fuelSpent, after: fuelAfter },
    water: { before: state.water, added: waterAdded, spent: waterConsumed, after: waterAfter },
    metal: { before: state.metal, added: 0, spent: metalSpent, after: metalAfter },
    components: { before: state.components, added: 0, spent: componentsSpent, after: componentsAfter },
    cable: { before: state.cable, added: cableProduced, spent: cableSpent, after: cableAfter },
    parts: { before: state.parts, added: partsProduced, spent: partsSpent, after: partsAfter },
    batteryCharge: {
      before: state.batteryCharge,
      added: decisions.batteryDelta > 0 ? decisions.batteryDelta : 0,
      spent: decisions.batteryDelta < 0 ? -decisions.batteryDelta : 0,
      after: batteryChargeAfter,
    },
  };

  return {
    shiftNumber: state.completedShifts + 1,
    sourceStateKey: getStateKey(state),
    canApply: true,
    errors: [],
    warnings,
    status: getMissionStatus(nextState, config),
    dieselInterval,
    dieselEnergy,
    solarEnergy,
    batteryDelta: decisions.batteryDelta,
    batteryRateLimit,
    energyBudget,
    energyAllocated,
    energyCaps,
    productionConstraints,
    waterAdded,
    waterConsumed,
    comfortBefore: state.comfort,
    comfortChange,
    comfortAfter,
    resourceLedger: ledger,
    recoveryAction: action,
    resilienceGained,
    causalNotes,
    nextState,
  };
}

export function applyShift(currentState: GridState, result: ShiftResult): GridState {
  if (!result.canApply || result.nextState === null) {
    throw new Error("Нельзя зафиксировать смену: план содержит ошибки или нарушения ограничений.");
  }
  if (getStateKey(currentState) !== result.sourceStateKey) {
    throw new Error("Состояние сети изменилось после расчёта предпросмотра; пересчитайте предпросмотр.");
  }
  return cloneGridState(result.nextState);
}

export function getStatusLabel(status: MissionStatus): string {
  if (status.kind === "ongoing") return "Миссия продолжается";
  if (status.kind === "won") return "Электроснабжение восстановлено";
  return "Авария: миссия не выполнена";
}
