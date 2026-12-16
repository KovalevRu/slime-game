import { BALANCE_CONFIG, clamp01, type BalanceConfig } from "../domain/balance.ts";
import { MISSION_CONFIG, getShiftEvent } from "../domain/mission.ts";
import {
  applyNextShiftDelivery,
  cloneGridState,
  getBatteryDeltaBounds,
  getBatteryRateLimit,
  getCableMaxLimit,
  getDieselInterval,
  getEffectivePumpYield,
  getEnergyCaps,
  getMissionStatus,
  getPassiveWaterBonus,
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
  ReferenceShiftOptima,
  ResidentCasualty,
  ResourceLedgerEntry,
  ShiftDecisions,
  ShiftEfficiencyEvaluation,
  ShiftResult,
  SimulationTimelineEvent,
  StationEfficiencyScore,
} from "../domain/types.ts";

function finite(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

function isWithin(value: number, minimum: number, maximum: number, tolerance: number): boolean {
  return value >= minimum - tolerance && value <= maximum + tolerance;
}

function getStoredWaterGain(state: GridState, config: MissionConfig, pumpEnergy: number, demand: number): number {
  const grossGain = getEffectivePumpYield(state, config) * pumpEnergy + getPassiveWaterBonus(state, config);
  const storageAvailable = (config.water.storageCapacity ?? Infinity) - state.water + demand;
  return Math.min(grossGain, Math.max(0, storageAvailable));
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
    accidents: [],
    damagedEquipment: [],
    casualtiesInShift: [],
    timeline: [],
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
  const cableMax = getCableMaxLimit(state, config);
  const limits = {
    cableCap: cableMax,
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
    cableCap: `c ≤ ${cableMax.toFixed(2).replace(/\.00$/, "")}`,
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

  const energyCaps = getEnergyCaps(decisions.switches, config, state);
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
    } else if (action === "greenhouse" && state.assets.greenhouseBuilt) {
      errors.push("Автономная теплица уже построена.");
    } else if (action === "purifier" && state.assets.purifierBuilt) {
      errors.push("Водоочиститель уже построен.");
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
  const waterConsumed = event.waterDemand;
  const waterAdded = getStoredWaterGain(state, config, decisions.switches.pump ? decisions.energy.pump : 0, waterConsumed);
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
    branch: repairedThisShift && config.totalShifts !== null && state.completedShifts + 1 >= config.totalShifts
      ? true : decisions.switches.branch,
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

  const nextState = applyNextShiftDelivery({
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
      ...state.assets,
      branchDamaged: branchDamagedAfter,
      inverterUpgraded: state.assets.inverterUpgraded || action === "inverter",
      batteryExpanded: state.assets.batteryExpanded || action === "battery",
      greenhouseBuilt: state.assets.greenhouseBuilt || action === "greenhouse",
      purifierBuilt: state.assets.purifierBuilt || action === "purifier",
      switches: switchesAfter,
    },
    casualties: [...state.casualties],
  }, config);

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
    fuel: { before: state.fuel, added: nextState.fuel - fuelAfter, spent: fuelSpent, after: nextState.fuel },
    water: { before: state.water, added: waterAdded, spent: waterConsumed, after: waterAfter },
    metal: { before: state.metal, added: nextState.metal - metalAfter, spent: metalSpent, after: nextState.metal },
    components: { before: state.components, added: nextState.components - componentsAfter, spent: componentsSpent, after: nextState.components },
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
    accidents: [],
    damagedEquipment: [],
    casualtiesInShift: [],
    timeline: [],
    nextState,
  };
}

function evalDieselLoss(x: number, config: MissionConfig): number {
  const d = config.diesel;
  return (
    (x - d.costQuadraticCenter) ** 2 +
    d.costLinearCoefficient * x +
    d.costWaveAmplitude * Math.sin(d.costWaveFrequency * x)
  );
}

/**
 * Unconstrained physical shift simulator: accepts ANY player decisions
 * (overloads, infeasible loads, broken-branch closures, wrong workshop plans)
 * and translates mistakes directly into world accidents, equipment damage,
 * outages, water depletion, and resident casualties.
 */
export function simulateShiftExecution(
  state: GridState,
  decisions: ShiftDecisions,
  config: MissionConfig = MISSION_CONFIG,
  referenceOptima?: ReferenceShiftOptima & { dpChosenValue?: number | null },
  balance: BalanceConfig = BALANCE_CONFIG,
): ShiftResult {
  const tol = config.numericTolerance;
  const shiftNumber = state.completedShifts + 1;
  const dieselInterval = getDieselInterval(state, config);
  const event = getShiftEvent(state.completedShifts, config);
  const solarEnergy = getSolarEnergy(state, config);
  const batteryBounds = getBatteryDeltaBounds(state, config);
  const batteryRateLimit = getBatteryRateLimit(state, config);
  const energyCaps = getEnergyCaps(decisions.switches, config, state);

  const timeline: SimulationTimelineEvent[] = [];
  const accidents: string[] = [];
  const warnings: string[] = [];
  const damagedEquipment: string[] = [];
  const casualtiesInShift: Array<{ id: string; name: string; cause: string }> = [];
  const newCasualtyMap = new Map<string, ResidentCasualty>();
  for (const prev of state.casualties) newCasualtyMap.set(prev.id, prev);

  const addCasualty = (id: string, name: string, cause: string) => {
    if (newCasualtyMap.has(id)) return;
    newCasualtyMap.set(id, { id, name, cause, shiftNumber });
    casualtiesInShift.push({ id, name, cause });
  };

  let dieselDamaged = state.assets.dieselDamaged;
  let batteryDamaged = state.assets.batteryDamaged;
  let pumpDamaged = state.assets.pumpDamaged;
  let workshopDamaged = state.assets.workshopDamaged;
  let residentialDamaged = state.assets.residentialDamaged;
  let substationDamaged = state.assets.substationDamaged;

  // 1. Diesel & Fuel physics (with overspeed/fuel grace from balance config)
  const rawX = decisions.dieselLoad;
  let dieselEnergy = 0;
  let fuelSpent = 0;
  let fuelAfter = state.fuel;
  let dieselNote = "";
  let fuelShortfall = 0;
  let effectiveDieselX = Math.max(0, Number.isFinite(rawX) ? rawX : 0);

  if (dieselDamaged) {
    dieselNote = "Дизель-генератор разрушен и не запускается (0 энергии).";
    timeline.push({
      progress: 0.08,
      severity: "accident",
      zoneId: "diesel",
      title: "Генератор выведен из строя",
      detail: dieselNote,
    });
  } else if (!Number.isFinite(rawX) || rawX < -tol) {
    dieselDamaged = true;
    fuelSpent = Math.min(state.fuel, 0.25);
    fuelAfter = Math.max(0, state.fuel - fuelSpent);
    dieselNote = `Недопустимая нагрузка x=${Number.isFinite(rawX) ? rawX.toFixed(2) : "NaN"} вызвала клин вала и разрушение дизель-генератора.`;
    accidents.push(dieselNote);
    damagedEquipment.push("Дизель-генератор");
    timeline.push({
      progress: 0.1,
      severity: "fatal",
      zoneId: "diesel",
      title: "💥 Клин и взрыв дизеля!",
      detail: dieselNote,
      residentId: "npc-olga",
    });
    addCasualty("npc-olga", "Ольга", "Клин и взрыв дизель-генератора из-за некорректной нагрузки");
  } else {
    const fuelNeeded = config.diesel.baseFuelCost + config.diesel.fuelPerLoad * rawX;
    if (rawX > config.diesel.maxLoad + balance.tolerances.dieselMaxOverspeedGrace) {
      dieselDamaged = true;
      fuelSpent = Math.min(state.fuel, fuelNeeded);
      fuelAfter = Math.max(0, state.fuel - fuelSpent);
      dieselEnergy = 0;
      dieselNote = `Разгон генератора до x=${rawX.toFixed(2)} (> 1,00) вызвал перегрев и взрыв турбины (выработка упала до 0).`;
      accidents.push(dieselNote);
      damagedEquipment.push("Дизель-генератор");
      timeline.push({
        progress: 0.12,
        severity: "fatal",
        zoneId: "diesel",
        title: "💥 ВЗРЫВ ДИЗЕЛЯ (перегрузка x > 1)!",
        detail: dieselNote,
        residentId: "npc-olga",
      });
      addCasualty("npc-olga", "Ольга", "Взрыв дизель-генератора при превышении максимальной нагрузки");
    } else if (fuelNeeded > state.fuel + 1e-4) {
      fuelShortfall = fuelNeeded - state.fuel;
      const burnFrac = fuelNeeded > 0 ? Math.max(0, Math.min(1, state.fuel / fuelNeeded)) : 0;
      fuelSpent = state.fuel;
      fuelAfter = 0;
      dieselEnergy = (config.diesel.baseEnergy + config.diesel.energyPerLoad * Math.min(rawX, config.diesel.maxLoad)) * burnFrac;

      if (fuelShortfall <= balance.tolerances.fuelOverburnGrace) {
        dieselNote = `Небольшой дефицит топлива (${fuelShortfall.toFixed(3)}): дизель доработал смену с перегревом и издержками, дав ${dieselEnergy.toFixed(2)} энергии.`;
        warnings.push(dieselNote);
        timeline.push({
          progress: 0.14,
          severity: "warn",
          zoneId: "diesel",
          title: "⚠ Перегрев дизеля (нехватка топлива)",
          detail: dieselNote,
        });
      } else if (fuelShortfall <= 0.25 && rawX <= dieselInterval.maximum + 0.2) {
        dieselNote = `Топливо кончилось досрочно при x=${rawX.toFixed(3)} (нужно ${fuelNeeded.toFixed(3)}, было ${state.fuel.toFixed(3)}): дизель заглох с перегревом, дав лишь ${dieselEnergy.toFixed(2)} кВт.`;
        accidents.push(dieselNote);
        timeline.push({
          progress: 0.15,
          severity: "accident",
          zoneId: "diesel",
          title: "⚠ Топливо выгорело, перегрев дизеля",
          detail: dieselNote,
        });
      } else {
        dieselDamaged = true;
        dieselEnergy *= 0.4;
        dieselNote = `Нехватка топлива при x=${rawX.toFixed(3)} (нужно ${fuelNeeded.toFixed(3)}, было ${state.fuel.toFixed(3)}): сухой ход взорвал генератор.`;
        accidents.push(dieselNote);
        damagedEquipment.push("Дизель-генератор");
        timeline.push({
          progress: 0.15,
          severity: "fatal",
          zoneId: "diesel",
          title: "💥 Перегрев и взрыв на сухом ходу!",
          detail: dieselNote,
          residentId: "npc-olga",
        });
        addCasualty("npc-olga", "Ольга", "Пожар и взрыв дизеля из-за топливного голодания");
      }
    } else {
      effectiveDieselX = Math.min(rawX, config.diesel.maxLoad);
      fuelSpent = Math.min(state.fuel, fuelNeeded);
      fuelAfter = Math.max(0, state.fuel - fuelSpent);
      dieselEnergy = config.diesel.baseEnergy + config.diesel.energyPerLoad * effectiveDieselX;
      const loss = evalDieselLoss(effectiveDieselX, config);
      const optLoss = referenceOptima?.dieselOptimalCost ?? 0.216;
      const costRatio = loss > 0 ? clamp01(optLoss / Math.max(optLoss, loss)) : 1;

      if (rawX > config.diesel.maxLoad + tol) {
        dieselNote = `Нагрузка x=${rawX.toFixed(2)} чуть выше номинала 1,00 — мощность ограничена до ${dieselEnergy.toFixed(2)} с повышенным износом.`;
        warnings.push(dieselNote);
        timeline.push({
          progress: 0.14,
          severity: "warn",
          zoneId: "diesel",
          title: "⚠ Небольшой перегруз оборотов дизеля",
          detail: dieselNote,
        });
      } else if (costRatio < balance.thresholds.dieselMinEfficiency) {
        dieselNote = `Дизель x=${effectiveDieselX.toFixed(3)} дал ${dieselEnergy.toFixed(2)} энергии при заметном перерасходе/износе (C=${loss.toFixed(3)}).`;
        warnings.push(dieselNote);
        timeline.push({
          progress: 0.14,
          severity: "warn",
          zoneId: "diesel",
          title: "⚠ Вибрация и повышенный износ дизеля",
          detail: dieselNote,
        });
      } else {
        dieselNote = `Дизель x=${effectiveDieselX.toFixed(3)} дал ${dieselEnergy.toFixed(2)} энергии и израсходовал ${fuelSpent.toFixed(3)} топлива.`;
        timeline.push({
          progress: 0.12,
          severity: "info",
          zoneId: "diesel",
          title: `Дизель запущен (x=${effectiveDieselX.toFixed(2)})`,
          detail: dieselNote,
        });
      }
    }
  }

  // 2. Battery physics
  const rawDeltaB = decisions.batteryDelta;
  let effectiveDeltaB = 0;
  let batteryChargeAfter = state.batteryCharge;
  let batteryNote = "";

  if (batteryDamaged) {
    batteryChargeAfter = 0;
    batteryNote = "Накопитель повреждён и отключён от шины.";
  } else if (!Number.isFinite(rawDeltaB) || rawDeltaB > batteryBounds.maxDelta + balance.tolerances.batteryBoundsGrace) {
    batteryDamaged = true;
    batteryChargeAfter = Math.max(0, state.batteryCharge * 0.4);
    effectiveDeltaB = Math.max(0, state.batteryCapacity - state.batteryCharge);
    batteryNote = `Перезаряд ΔB=${Number.isFinite(rawDeltaB) ? rawDeltaB.toFixed(2) : "NaN"} > +${batteryBounds.maxDelta.toFixed(2)}: пробой и возгорание аккумуляторной сборки!`;
    accidents.push(batteryNote);
    damagedEquipment.push("Аккумуляторная батарея");
    timeline.push({
      progress: 0.25,
      severity: "accident",
      zoneId: "battery",
      title: "⚡ Пробой и пожар батареи!",
      detail: batteryNote,
    });
  } else if (rawDeltaB < batteryBounds.minDelta - balance.tolerances.batteryBoundsGrace) {
    batteryDamaged = true;
    const maxActualDraw = Math.max(0, -batteryBounds.minDelta);
    effectiveDeltaB = -maxActualDraw * 0.4;
    batteryChargeAfter = 0;
    batteryNote = `Глубокий переразряд ΔB=${rawDeltaB.toFixed(2)} < ${batteryBounds.minDelta.toFixed(2)}: контроллер выбило, батарея вышла из строя.`;
    accidents.push(batteryNote);
    damagedEquipment.push("Аккумуляторная батарея");
    timeline.push({
      progress: 0.25,
      severity: "accident",
      zoneId: "battery",
      title: "⚠ Глубокий разряд — батарея повреждена!",
      detail: batteryNote,
    });
  } else if (rawDeltaB > batteryBounds.maxDelta + tol || rawDeltaB < batteryBounds.minDelta - tol) {
    effectiveDeltaB = Math.max(batteryBounds.minDelta, Math.min(batteryBounds.maxDelta, rawDeltaB));
    batteryChargeAfter = Math.min(state.batteryCapacity, Math.max(0, state.batteryCharge + effectiveDeltaB));
    batteryNote = `ΔB=${rawDeltaB.toFixed(2)} незначительно вышел за предел — сработал ограничитель с издержками (применено ${effectiveDeltaB.toFixed(2)}).`;
    warnings.push(batteryNote);
    timeline.push({
      progress: 0.24,
      severity: "warn",
      zoneId: "battery",
      title: "⚠ Сработал ограничитель батареи",
      detail: batteryNote,
    });
  } else {
    effectiveDeltaB = rawDeltaB;
    batteryChargeAfter = Math.min(state.batteryCapacity, Math.max(0, state.batteryCharge + rawDeltaB));
    batteryNote =
      Math.abs(rawDeltaB) <= 1e-6
        ? "Батарея в резерве (ΔB = 0)."
        : rawDeltaB > 0
          ? `Заряд батареи +${rawDeltaB.toFixed(2)}.`
          : `Разряд батареи ${rawDeltaB.toFixed(2)}.`;
  }

  let actualBudget = Math.max(0, dieselEnergy + solarEnergy - effectiveDeltaB);
  const theoreticalBudget = Math.max(0, dieselEnergy + solarEnergy - rawDeltaB);

  if (substationDamaged) {
    actualBudget *= 0.75;
    const msg = "Шина подстанции была повреждена в прошлой смене: пропускная мощность снижена на 25% до ремонта.";
    warnings.push(msg);
    timeline.push({
      progress: 0.3,
      severity: "warn",
      zoneId: "substation",
      title: "⚠ Повреждённая шина (−25% к мощности)",
      detail: msg,
    });
  }

  // 3. Broken branch short-circuit check
  let branchShortCircuited = false;
  if (state.assets.branchDamaged && decisions.switches.branch) {
    branchShortCircuited = true;
    actualBudget *= 0.55;
    const fatalShort = decisions.switches.residential && decisions.energy.residential > 0.2;
    const scMsg = fatalShort
      ? "Подано напряжение на оборванную линию Б1–Б2: мощное короткое замыкание выжгло ввод и унесло жизнь Максима!"
      : "Замкнут рубильник на оборванном ответвлении Б1–Б2: короткое замыкание просадило сеть!";
    accidents.push(scMsg);
    timeline.push({
      progress: 0.34,
      severity: fatalShort ? "fatal" : "accident",
      zoneId: "blocks",
      title: "⚡ КЗ на оборванной линии Б1–Б2!",
      detail: scMsg,
      residentId: fatalShort ? "npc-max" : undefined,
    });
    if (fatalShort) {
      addCasualty("npc-max", "Максим", "Поражение электрической дугой при включении оборванной линии Б1–Б2");
    }
  }

  // 4. Grid allocation, cap faults & overload blackout
  const reqRes = Number.isFinite(decisions.energy.residential) ? decisions.energy.residential : 0;
  const reqPump = Number.isFinite(decisions.energy.pump) ? decisions.energy.pump : 0;
  const reqWork = Number.isFinite(decisions.energy.workshop) ? decisions.energy.workshop : 0;
  const energyAllocated = Math.max(0, reqRes) + Math.max(0, reqPump) + Math.max(0, reqWork);

  let delRes = Math.max(0, reqRes);
  let delPump = Math.max(0, reqPump);
  let delWork = Math.max(0, reqWork);

  if (reqRes < -tol || reqPump < -tol || reqWork < -tol) {
    const msg = "Отрицательное значение мощности вызвало сбой автоматики на подстанции.";
    accidents.push(msg);
    delRes = Math.max(0, delRes);
    delPump = Math.max(0, delPump);
    delWork = Math.max(0, delWork);
    timeline.push({
      progress: 0.38,
      severity: "accident",
      zoneId: "substation",
      title: "⚠ Сбой подстанции",
      detail: msg,
    });
  }

  // Feeding switched-off feeders or exceeding line caps
  const checkLineFault = (
    label: string,
    zoneId: string,
    on: boolean,
    req: number,
    cap: number,
  ): number => {
    if (req <= tol) return 0;
    if (!on) {
      const msg = `На отключённый фидер «${label}» подано ${req.toFixed(2)} кВт — пробой изоляции впустую сжёг мощность.`;
      accidents.push(msg);
      timeline.push({
        progress: 0.4,
        severity: "accident",
        zoneId,
        title: `⚡ Пробой на выкл. линии (${label})`,
        detail: msg,
      });
      return 0;
    }
    if (req > cap + tol) {
      const capGrace = Math.max(balance.tolerances.lineCapGraceAbs, cap * balance.tolerances.lineCapGraceFraction);
      if (req <= cap + capGrace) {
        const msg = `Линия «${label}» чуть выше номинала (${req.toFixed(2)} > ${cap}) — автоматика ограничила подачу до ${cap.toFixed(2)} с нагревом.`;
        warnings.push(msg);
        timeline.push({
          progress: 0.42,
          severity: "warn",
          zoneId,
          title: `⚠ Нагрев линии: ${label}`,
          detail: msg,
        });
        return cap;
      }
      const msg = `Превышен предел линии «${label}» (${req.toFixed(2)} > ${cap}): перегорел линейный трансформатор на подстанции!`;
      accidents.push(msg);
      damagedEquipment.push(`Трансформатор (${label})`);
      if (zoneId === "residential") residentialDamaged = true;
      if (zoneId === "pump") pumpDamaged = true;
      if (zoneId === "workshop") workshopDamaged = true;
      timeline.push({
        progress: 0.42,
        severity: "accident",
        zoneId,
        title: `💥 Перегрузка линии: ${label} (сгорел трансформатор)!`,
        detail: msg,
      });
      return zoneId === "residential" ? cap * 0.45 : 0;
    }
    return req;
  };

  const effectiveResCap = residentialDamaged ? energyCaps.residential * 0.5 : energyCaps.residential;
  if (residentialDamaged && delRes > effectiveResCap + tol && decisions.switches.residential) {
    const msg = `Жилая линия работает через сгоревший трансформатор (потолок снижен до ${effectiveResCap.toFixed(2)} кВт).`;
    warnings.push(msg);
    delRes = effectiveResCap;
    timeline.push({
      progress: 0.41,
      severity: "warn",
      zoneId: "residential",
      title: "⚠ Сгоревший трансформатор жилья (50% потолка)",
      detail: msg,
    });
  } else {
    delRes = checkLineFault("Жилой квартал", "residential", decisions.switches.residential, delRes, effectiveResCap);
  }
  delPump = pumpDamaged ? 0 : checkLineFault("Водонасосная", "pump", decisions.switches.pump, delPump, energyCaps.pump);
  delWork = workshopDamaged ? 0 : checkLineFault("Цех", "workshop", decisions.switches.workshop, delWork, energyCaps.workshop);

  // Total grid overload
  let gridBlackout = false;
  if (energyAllocated > actualBudget + 0.02) {
    const overload = energyAllocated - actualBudget;
    const budgetGrace = Math.max(
      balance.tolerances.gridOverloadGraceAbs,
      actualBudget * balance.tolerances.gridOverloadGraceFraction,
    );
    if (overload <= budgetGrace && actualBudget > 0.15) {
      const ratio = Math.max(0, actualBudget / Math.max(0.01, energyAllocated));
      delRes *= ratio;
      delPump *= ratio;
      delWork *= ratio;
      const msg = `Лёгкий перегруз бюджета (${energyAllocated.toFixed(2)} > ${actualBudget.toFixed(2)}): подстанция удержала сеть с издержками (подача ${(ratio * 100).toFixed(0)}%).`;
      warnings.push(msg);
      timeline.push({
        progress: 0.46,
        severity: "warn",
        zoneId: "substation",
        title: "⚠ Напряжение просело (в пределах допуска)",
        detail: msg,
      });
    } else if (overload > 1.2 || actualBudget <= 0.15) {
      gridBlackout = true;
      substationDamaged = true;
      delRes = 0;
      delPump = 0;
      delWork = 0;
      const lethalArc = overload > balance.tolerances.substationFatalOverload;
      const msg = lethalArc
        ? `Критическая перегрузка подстанции (${energyAllocated.toFixed(2)} > ${actualBudget.toFixed(2)}) вызвала взрыв шины и тотальный блэкаут! Монтёр Дима погиб при аварии.`
        : `Перегрузка подстанции (${energyAllocated.toFixed(2)} > ${actualBudget.toFixed(2)}) выбила автоматы — посёлок полностью обесточен!`;
      accidents.push(msg);
      damagedEquipment.push("Силовая шина подстанции");
      timeline.push({
        progress: 0.48,
        severity: lethalArc ? "fatal" : "accident",
        zoneId: "substation",
        title: lethalArc ? "💥 ВЗРЫВ ПОДСТАНЦИИ И БЛЭКАУТ!" : "💥 ПЕРЕГРУЗКА — БЛЭКАУТ!",
        detail: msg,
        residentId: lethalArc ? "npc-dima" : undefined,
      });
      if (lethalArc) {
        addCasualty("npc-dima", "Дима", "Взрыв дуги на силовой шине подстанции из-за критической перегрузки сети");
      }
    } else {
      const ratio = Math.max(0, (actualBudget / Math.max(0.01, energyAllocated)) * 0.78);
      delRes *= ratio;
      delPump *= ratio;
      delWork *= ratio;
      const msg = `Превышен бюджет энергии (${energyAllocated.toFixed(2)} > ${actualBudget.toFixed(2)}): аварийная просадка напряжения снизила питание до ${(ratio * 100).toFixed(0)}%.`;
      accidents.push(msg);
      timeline.push({
        progress: 0.48,
        severity: "accident",
        zoneId: "substation",
        title: "⚠ Аварийная просадка на подстанции",
        detail: msg,
      });
    }
  } else if (actualBudget < 0.05 && energyAllocated <= 0.05) {
    gridBlackout = true;
  }

  // 5. Water & Living Comfort physics
  const waterConsumed = event.waterDemand;
  const waterAdded = getStoredWaterGain(state, config, pumpDamaged || !decisions.switches.pump ? 0 : delPump, waterConsumed);
  const rawWaterAfter = state.water + waterAdded - waterConsumed;
  let waterAfter = Math.max(0, rawWaterAfter);

  if (rawWaterAfter <= tol) {
    const msg = `Запас воды полностью исчерпан (${rawWaterAfter.toFixed(2)} → 0,00)! Смотритель Иван и повар Анна погибли от обезвоживания.`;
    accidents.push(msg);
    timeline.push({
      progress: 0.62,
      severity: "fatal",
      zoneId: "pump",
      title: "☠ ПОСЁЛОК ОСТАЛСЯ БЕЗ ВОДЫ!",
      detail: msg,
      residentId: "npc-ivan",
    });
    addCasualty("npc-ivan", "Иван", "Критическое обезвоживание посёлка при нулевом запасе воды");
    addCasualty("npc-anna", "Анна", "Остановка жизнеобеспечения столовой из-за полного исчерпания воды");
  } else if (waterAfter < config.water.minimumVictory) {
    timeline.push({
      progress: 0.6,
      severity: "warn",
      zoneId: "pump",
      title: `⚠ Нехватка воды (${waterAfter.toFixed(2)})`,
      detail: `Насос дал только +${waterAdded.toFixed(2)}, запас упал ниже целевых ${config.water.minimumVictory}.`,
    });
  }

  const residentialServed =
    !state.assets.branchDamaged &&
    decisions.switches.residential &&
    decisions.switches.branch &&
    delRes + tol >= balance.tolerances.residentialComfortThreshold;

  let comfortChange = residentialServed ? config.comfort.gainWhenPowered : -config.comfort.lossWhenDisrupted;
  if (gridBlackout || branchShortCircuited || delRes < 1.0) {
    comfortChange = Math.min(comfortChange, -2);
  }
  let comfortAfter = Math.min(config.comfort.maximum, Math.max(0, state.comfort + comfortChange));

  if (comfortAfter <= 1 || (gridBlackout && !decisions.switches.residential)) {
    const msg = gridBlackout
      ? "Полное отключение света и тепла в жилых домах: жители получили критическое переохлаждение!"
      : "Сильный дефицит энергии в домах обрушил комфорт до опасного уровня.";
    accidents.push(msg);
    timeline.push({
      progress: 0.68,
      severity: comfortAfter === 0 ? "fatal" : "accident",
      zoneId: "residential",
      title: comfortAfter === 0 ? "☠ ОБЕСТОЧИВАНИЕ И ЗАМЕРЗАНИЕ!" : "⚠ Холод в жилом квартале",
      detail: msg,
      residentId: comfortAfter === 0 ? "npc-anna" : undefined,
    });
    if (comfortAfter === 0) {
      addCasualty("npc-anna", "Анна", "Критическое переохлаждение при полном обесточивании жилого сектора");
    }
  } else if (!residentialServed) {
    timeline.push({
      progress: 0.66,
      severity: "warn",
      zoneId: "residential",
      title: `⚠ Снижение комфорта (${state.comfort} → ${comfortAfter})`,
      detail: `На жилой сектор дошло ${delRes.toFixed(2)} кВт (или линия Б1–Б2 не запитана).`,
    });
  }

  // 6. Workshop production physics
  const reqCable = Number.isFinite(decisions.production.cable) ? decisions.production.cable : 0;
  const reqParts = Number.isFinite(decisions.production.parts) ? decisions.production.parts : 0;
  const productionConstraints = getProductionConstraints(
    state,
    decisions.switches.workshop ? delWork : 0,
    Math.max(0, reqCable),
    Math.max(0, reqParts),
    config,
  );
  const failedProd = productionConstraints.filter((c) => !c.satisfied);

  let cableProduced = 0;
  let partsProduced = 0;
  let metalSpent = 0;
  let componentsSpent = 0;

  if (workshopDamaged && (reqCable > tol || reqParts > tol)) {
    const msg = "Цех обесточен или повреждён — станки не запустились, выпуск равен 0.";
    accidents.push(msg);
    timeline.push({
      progress: 0.74,
      severity: "accident",
      zoneId: "workshop",
      title: "⚠ Простой повреждённого цеха",
      detail: msg,
    });
  } else if (reqCable < -tol || reqParts < -tol) {
    workshopDamaged = true;
    const msg = "Отрицательный план выпуска сбил ЧПУ станка — механическая поломка в цехе!";
    accidents.push(msg);
    damagedEquipment.push("Станки производственного цеха");
    timeline.push({
      progress: 0.74,
      severity: "accident",
      zoneId: "workshop",
      title: "💥 Поломка станка (отрицательный ввод)",
      detail: msg,
    });
  } else if (failedProd.length > 0 && (reqCable > tol || reqParts > tol)) {
    const maxViolation = Math.max(0, ...failedProd.map((f) => f.used - f.available));
    if (maxViolation <= balance.tolerances.productionConstraintGrace) {
      let scale = 1;
      for (const f of failedProd) {
        if (f.used > 1e-6) {
          scale = Math.min(scale, Math.max(0, f.available / f.used));
        }
      }
      cableProduced = Math.max(0, Math.floor(reqCable * scale * 1000) / 1000);
      partsProduced = Math.max(0, Math.floor(reqParts * scale * 1000) / 1000);
      metalSpent = config.production.metalPerCable * cableProduced + config.production.metalPerPart * partsProduced;
      componentsSpent = config.production.componentsPerCable * cableProduced + config.production.componentsPerPart * partsProduced;
      const msg = `План цеха чуть превысил предел (${maxViolation.toFixed(3)}) — выпуск урезан до ${cableProduced.toFixed(2)} каб. и ${partsProduced.toFixed(2)} дет. без поломки станка.`;
      warnings.push(msg);
      timeline.push({
        progress: 0.74,
        severity: "warn",
        zoneId: "workshop",
        title: "⚠ Корректировка выпуска в цехе",
        detail: msg,
      });
    } else {
      workshopDamaged = true;
      metalSpent = Math.min(state.metal, (config.production.metalPerCable * reqCable + config.production.metalPerPart * reqParts) * 0.5);
      componentsSpent = Math.min(state.components, (config.production.componentsPerCable * reqCable + config.production.componentsPerPart * reqParts) * 0.5);
      const reasonText = failedProd.map((f) => f.expression).join("; ");
      const extreme = reqCable + reqParts > delWork + 2.5 || reqCable > 2;
      const msg = `Перегрузка цеха (${reasonText}) привела к заклиниванию станков: сырьё испорчено, выпуск = 0!${extreme ? " Мастер Сергей погиб при разрыве оснастки!" : ""}`;
      accidents.push(msg);
      damagedEquipment.push("Станки производственного цеха");
      timeline.push({
        progress: 0.76,
        severity: extreme ? "fatal" : "accident",
        zoneId: "workshop",
        title: extreme ? "💥 РАЗРЫВ СТАНКА В ЦЕХЕ!" : "💥 Заклинило станки в цехе!",
        detail: msg,
        residentId: extreme ? "npc-sergey" : undefined,
      });
      if (extreme) {
        addCasualty("npc-sergey", "Сергей", "Тяжёлая авария на заклинившем станке из-за невыполнимого плана выпуска");
      }
    }
  } else {
    cableProduced = Math.max(0, reqCable);
    partsProduced = Math.max(0, reqParts);
    metalSpent = config.production.metalPerCable * cableProduced + config.production.metalPerPart * partsProduced;
    componentsSpent = config.production.componentsPerCable * cableProduced + config.production.componentsPerPart * partsProduced;
    if (cableProduced > tol || partsProduced > tol) {
      timeline.push({
        progress: 0.74,
        severity: "info",
        zoneId: "workshop",
        title: `Цех: +${cableProduced.toFixed(2)} каб., +${partsProduced.toFixed(2)} дет.`,
        detail: `Производственный план выполнен без перегрузок.`,
      });
    }
  }

  const metalAfter = Math.max(0, state.metal - metalSpent);
  const componentsAfter = Math.max(0, state.components - componentsSpent);
  const cableBeforeRecovery = state.cable + cableProduced;
  const partsBeforeRecovery = state.parts + partsProduced;

  // 7. Development / Recovery project physics
  let cableSpent = 0;
  let partsSpent = 0;
  let resilienceGained = 0;
  let branchDamagedAfter = state.assets.branchDamaged;
  let inverterAfter = state.assets.inverterUpgraded;
  let batteryExpandedAfter = state.assets.batteryExpanded;
  let greenhouseBuiltAfter = state.assets.greenhouseBuilt;
  let purifierBuiltAfter = state.assets.purifierBuilt;
  let recoveryNote = "План развития: ожидание без затрат материалов.";
  const action = decisions.recoveryAction;

  if (action !== null) {
    const def = config.upgrades[action];
    const alreadyDone =
      (action === "repair" && !state.assets.branchDamaged) ||
      (action === "inverter" && state.assets.inverterUpgraded) ||
      (action === "battery" && state.assets.batteryExpanded) ||
      (action === "greenhouse" && state.assets.greenhouseBuilt) ||
      (action === "purifier" && state.assets.purifierBuilt);
    if (alreadyDone) {
      recoveryNote = `Проект «${def.name}» уже был построен ранее — бригада отработала впустую.`;
      timeline.push({
        progress: 0.85,
        severity: "warn",
        zoneId: "depot",
        title: `⚠ «${def.name}» уже установлен`,
        detail: recoveryNote,
      });
    } else if (cableBeforeRecovery + tol < def.cableCost || partsBeforeRecovery + tol < def.partsCost) {
      recoveryNote = `Срыв монтажа «${def.name}»: на складе лишь ${cableBeforeRecovery.toFixed(2)} каб. / ${partsBeforeRecovery.toFixed(2)} дет. (нужно ${def.cableCost} / ${def.partsCost}).`;
      accidents.push(recoveryNote);
      timeline.push({
        progress: 0.86,
        severity: "accident",
        zoneId: "depot",
        title: `💥 Срыв стройки: нехватка материалов!`,
        detail: recoveryNote,
      });
    } else {
      cableSpent = def.cableCost;
      partsSpent = def.partsCost;
      resilienceGained = def.reward;
      if (action === "repair") branchDamagedAfter = false;
      if (action === "inverter") inverterAfter = true;
      if (action === "battery") batteryExpandedAfter = true;
      if (action === "greenhouse") greenhouseBuiltAfter = true;
      if (action === "purifier") purifierBuiltAfter = true;
      recoveryNote = `Проект «${def.name}» успешно смонтирован на площадке.`;
      timeline.push({
        progress: 0.86,
        severity: "info",
        zoneId: "depot",
        title: `✓ Построено: ${def.name}`,
        detail: recoveryNote,
      });
    }
  }

  const cableAfter = Math.max(0, cableBeforeRecovery - cableSpent);
  const partsAfter = Math.max(0, partsBeforeRecovery - partsSpent);
  const batteryCapacityAfter =
    state.batteryCapacity + (batteryExpandedAfter && !state.assets.batteryExpanded ? config.upgrades.battery.batteryCapacityBonus : 0);
  const clampedBatteryCharge = Math.min(batteryCapacityAfter, Math.max(0, batteryChargeAfter));

  // 8. Background efficiency evaluation against hidden reference algorithms
  let evaluation: ShiftEfficiencyEvaluation | undefined;
  if (referenceOptima) {
    const stations: StationEfficiencyScore[] = [];

    // 01 Diesel efficiency
    const dieselLoss = evalDieselLoss(effectiveDieselX, config);
    let dieselEff = 1;
    if (dieselDamaged || !Number.isFinite(rawX) || rawX < -tol || rawX > config.diesel.maxLoad + balance.tolerances.dieselMaxOverspeedGrace || fuelShortfall > balance.tolerances.fuelOverburnGrace) {
      dieselEff = 0;
    } else {
      const costScore = referenceOptima.dieselOptimalCost > 0
        ? clamp01(referenceOptima.dieselOptimalCost / Math.max(referenceOptima.dieselOptimalCost, dieselLoss))
        : 1;
      const powerScore = referenceOptima.dieselOptimalEnergy > 0
        ? clamp01(dieselEnergy / (referenceOptima.dieselOptimalEnergy * 0.9))
        : 1;
      dieselEff = clamp01(0.65 * costScore + 0.35 * powerScore);
      if (batteryDamaged) dieselEff *= 0.65;
    }
    stations.push({
      station: "diesel",
      efficiency: dieselEff,
      threshold: balance.thresholds.dieselMinEfficiency,
      passed: dieselEff >= balance.thresholds.dieselMinEfficiency,
      playerMetric: `x=${Number.isFinite(rawX) ? rawX.toFixed(3) : "—"}, C=${dieselLoss.toFixed(3)}, E_д=${dieselEnergy.toFixed(2)}`,
      optimalMetric: `x*=${referenceOptima.dieselOptimalX.toFixed(3)}, C*=${referenceOptima.dieselOptimalCost.toFixed(3)}, E*=${referenceOptima.dieselOptimalEnergy.toFixed(2)}`,
      deficitSummary: dieselDamaged
        ? "Генератор разрушен"
        : `Выработка ${(dieselEnergy - referenceOptima.dieselOptimalEnergy).toFixed(2)}, потери +${Math.max(0, dieselLoss - referenceOptima.dieselOptimalCost).toFixed(3)}`,
    });

    // 02 Lagrange efficiency
    const weights = config.lagrange.weights;
    const playerUtility =
      weights[0] * Math.log1p(decisions.switches.residential ? delRes : 0) +
      weights[1] * Math.log1p(decisions.switches.pump && !pumpDamaged ? delPump : 0) +
      weights[2] * Math.log1p(decisions.switches.workshop && !workshopDamaged ? delWork : 0);
    let lagrangeEff = referenceOptima.lagrangeOptimalUtility > 0
      ? clamp01(playerUtility / referenceOptima.lagrangeOptimalUtility)
      : 1;
    if (branchShortCircuited || gridBlackout) lagrangeEff = Math.min(lagrangeEff, 0.2);
    if (pumpDamaged) lagrangeEff *= 0.65;
    stations.push({
      station: "lagrange",
      efficiency: lagrangeEff,
      threshold: balance.thresholds.lagrangeMinEfficiency,
      passed: lagrangeEff >= balance.thresholds.lagrangeMinEfficiency,
      playerMetric: `U=${playerUtility.toFixed(2)} (${delRes.toFixed(2)} / ${delPump.toFixed(2)} / ${delWork.toFixed(2)})`,
      optimalMetric: `U*=${referenceOptima.lagrangeOptimalUtility.toFixed(2)} (${referenceOptima.lagrangeOptimalAllocation.residential.toFixed(2)} / ${referenceOptima.lagrangeOptimalAllocation.pump.toFixed(2)} / ${referenceOptima.lagrangeOptimalAllocation.workshop.toFixed(2)})`,
      deficitSummary: gridBlackout
        ? "Блэкаут подстанции"
        : branchShortCircuited
          ? "Короткое замыкание Б1–Б2"
          : `Дефицит полезности ΔU = ${Math.max(0, referenceOptima.lagrangeOptimalUtility - playerUtility).toFixed(2)}`,
    });

    // 03 Simplex efficiency
    const playerZ =
      config.production.cableObjectiveWeight * cableProduced +
      config.production.partsObjectiveWeight * partsProduced;
    const optZ = referenceOptima.simplexOptimalValue;
    const simplexEff = config.endurance && !decisions.switches.workshop
      ? Number(reqCable <= tol && reqParts <= tol)
      : workshopDamaged
      ? 0
      : optZ > 0
        ? clamp01(playerZ / optZ)
        : 1;
    stations.push({
      station: "simplex",
      efficiency: simplexEff,
      threshold: balance.thresholds.simplexMinEfficiency,
      passed: simplexEff >= balance.thresholds.simplexMinEfficiency,
      playerMetric: `Z=${playerZ.toFixed(2)} (каб=${cableProduced.toFixed(2)}, дет=${partsProduced.toFixed(2)})`,
      optimalMetric: `Z*=${optZ.toFixed(2)} (каб=${referenceOptima.simplexOptimalPlan.cable.toFixed(2)}, дет=${referenceOptima.simplexOptimalPlan.parts.toFixed(2)})`,
      deficitSummary: workshopDamaged
        ? "Станки цеха вышли из строя"
        : `Недовыпуск ΔZ = ${Math.max(0, optZ - playerZ).toFixed(2)}`,
    });

    // 04 DP efficiency
    const chosenVal = referenceOptima.dpChosenValue ?? null;
    const optDpVal = referenceOptima.dpOptimalValue;
    const recoveryFailed =
      action !== null &&
      ((action === "repair" && !state.assets.branchDamaged) ||
        (action === "inverter" && state.assets.inverterUpgraded) ||
        (action === "battery" && state.assets.batteryExpanded) ||
        (action === "greenhouse" && state.assets.greenhouseBuilt) ||
        (action === "purifier" && state.assets.purifierBuilt) ||
        cableBeforeRecovery + tol < config.upgrades[action].cableCost ||
        partsBeforeRecovery + tol < config.upgrades[action].partsCost);
    let dpEff = 1;
    if (recoveryFailed) {
      dpEff = 0.15;
    } else if (action === referenceOptima.dpOptimalAction) {
      dpEff = 1;
    } else if (optDpVal !== null && chosenVal === null) {
      dpEff = 0;
    } else if (optDpVal !== null && optDpVal > 0 && chosenVal !== null) {
      dpEff = clamp01(chosenVal / optDpVal);
    }
    stations.push({
      station: "dp",
      efficiency: dpEff,
      threshold: balance.thresholds.dpMinEfficiency,
      passed: dpEff >= balance.thresholds.dpMinEfficiency,
      playerMetric: `${action ?? "wait"}${chosenVal === null ? " (V=−∞)" : ` (V=${chosenVal})`}`,
      optimalMetric: `${referenceOptima.dpOptimalAction ?? "wait"}${optDpVal === null ? " (V*=−∞)" : ` (V*=${optDpVal})`}`,
      deficitSummary: recoveryFailed
        ? "Срыв строительства (нехватка материалов или дубль)"
        : chosenVal === null && optDpVal !== null
          ? "Выбранная траектория не обеспечивает победу"
          : `Потеря ценности Беллмана ΔV = ${optDpVal !== null && chosenVal !== null ? Math.max(0, optDpVal - chosenVal).toFixed(1) : "0"}`,
    });

    const overallEfficiency =
      balance.weights.diesel * dieselEff +
      balance.weights.lagrange * lagrangeEff +
      balance.weights.simplex * simplexEff +
      balance.weights.dp * dpEff;
    const survivedThreshold = overallEfficiency >= balance.thresholds.survivalOverall;

    evaluation = {
      overallEfficiency,
      survivalThreshold: balance.thresholds.survivalOverall,
      survivedThreshold,
      stations,
    };

    if (!survivedThreshold && accidents.length === 0) {
      const pct = Math.round(overallEfficiency * 100);
      const thrPct = Math.round(balance.thresholds.survivalOverall * 100);
      const msg = `Суммарная эффективность решений (${pct}%) ниже порога выживания (${thrPct}%): накопившийся перерасход и дефицит привели к падению запаса воды и сбою подстанции!`;
      accidents.push(msg);
      waterAfter = Math.max(0, waterAfter - 0.5);
      comfortAfter = Math.max(0, comfortAfter - 1);
      timeline.push({
        progress: 0.9,
        severity: "accident",
        zoneId: "substation",
        title: `⚠ Эффективность ${pct}% < порога ${thrPct}%!`,
        detail: msg,
      });
    } else if (survivedThreshold && accidents.length === 0 && warnings.length > 0) {
      const pct = Math.round(overallEfficiency * 100);
      timeline.push({
        progress: 0.92,
        severity: "info",
        zoneId: "substation",
        title: `✓ Порог выживания пройден (${pct}%)`,
        detail: "Посёлок пережил смену с допустимыми техническими издержками.",
      });
    }
  }

  const nextState = applyNextShiftDelivery({
    completedShifts: state.completedShifts + 1,
    fuel: fuelAfter,
    water: waterAfter,
    metal: metalAfter,
    components: componentsAfter,
    cable: cableAfter,
    parts: partsAfter,
    batteryCharge: clampedBatteryCharge,
    batteryCapacity: batteryCapacityAfter,
    comfort: comfortAfter,
    resilienceScore: state.resilienceScore + resilienceGained,
    assets: {
      branchDamaged: branchDamagedAfter,
      inverterUpgraded: inverterAfter,
      batteryExpanded: batteryExpandedAfter,
      greenhouseBuilt: greenhouseBuiltAfter,
      purifierBuilt: purifierBuiltAfter,
      dieselDamaged,
      batteryDamaged,
      pumpDamaged,
      workshopDamaged,
      residentialDamaged,
      substationDamaged,
      switches: {
        ...decisions.switches,
        branch: branchShortCircuited ? false : decisions.switches.branch,
      },
    },
    casualties: Array.from(newCasualtyMap.values()),
  }, config);

  const causalNotes: string[] = [
    `${dieselNote} ${batteryNote}`,
    `Бюджет по факту: ${actualBudget.toFixed(2)} (заявлено ${energyAllocated.toFixed(2)}; солнце ${solarEnergy.toFixed(2)}).`,
    `Вода: насос +${waterAdded.toFixed(2)}, расход −${waterConsumed.toFixed(2)} → ${waterAfter.toFixed(2)}.`,
    `Цех: кабель +${cableProduced.toFixed(2)}, детали +${partsProduced.toFixed(2)}.`,
    recoveryNote,
  ];

  const ledger: Record<LedgerResourceId, ResourceLedgerEntry> = {
    fuel: { before: state.fuel, added: nextState.fuel - fuelAfter, spent: fuelSpent, after: nextState.fuel },
    water: { before: state.water, added: waterAdded, spent: waterConsumed, after: waterAfter },
    metal: { before: state.metal, added: nextState.metal - metalAfter, spent: metalSpent, after: nextState.metal },
    components: { before: state.components, added: nextState.components - componentsAfter, spent: componentsSpent, after: nextState.components },
    cable: { before: state.cable, added: cableProduced, spent: cableSpent, after: cableAfter },
    parts: { before: state.parts, added: partsProduced, spent: partsSpent, after: partsAfter },
    batteryCharge: {
      before: state.batteryCharge,
      added: Math.max(0, clampedBatteryCharge - state.batteryCharge),
      spent: Math.max(0, state.batteryCharge - clampedBatteryCharge),
      after: clampedBatteryCharge,
    },
  };

  return {
    shiftNumber,
    sourceStateKey: getStateKey(state),
    canApply: true,
    errors: accidents,
    warnings,
    status: getMissionStatus(nextState, config),
    dieselInterval,
    dieselEnergy,
    solarEnergy,
    batteryDelta: rawDeltaB,
    batteryRateLimit,
    energyBudget: theoreticalBudget,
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
    accidents,
    damagedEquipment,
    casualtiesInShift,
    timeline: timeline.sort((a, b) => a.progress - b.progress),
    evaluation,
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
