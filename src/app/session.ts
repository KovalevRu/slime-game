import {
  createBrokenLinesSession,
  createGridDpLearningSession,
  createLagrangeSession,
  createSimplexSession,
  createProductionSimplexProblem,
  dieselCost,
  getNextPivot,
  getSimplexSolution,
  solveBrokenLinesToEnd,
  solveGridDpToEnd,
  solveLagrangeToEnd,
  solveSimplexToEnd,
  type BrokenLinesSession,
  type DpLearningSession,
  type DpResult,
  type LagrangeSession,
  type SimplexProblem,
  type SimplexSession,
} from "../algorithms/index.ts";
import { BALANCE_CONFIG } from "../domain/balance.ts";
import {
  createWaveManagerState,
  isSurgeScheduled,
  tryPickSolvableSurge,
  type WaveManagerState,
} from "../domain/events.ts";
import {
  DEFAULT_PROFILE_ID,
  ENDURANCE_FORECAST_LENGTH,
  FIELD_REPAIR_COST,
  MISSION_CONFIG,
  createEnduranceConfig,
  createInitialGridState,
  getMissionProfile,
} from "../domain/mission.ts";
import {
  REPAIRABLE_ASSET_LABELS,
  cloneGridState,
  getBatteryDeltaBounds,
  getCableMaxLimit,
  getDieselInterval,
  getEnergyCaps,
  getMissionStatus,
  getSolarEnergy,
} from "../domain/model.ts";
import type {
  AlgorithmStepAudit,
  EnergyAllocation,
  GridState,
  LineSwitchId,
  LineSwitchSet,
  MissionConfig,
  MissionProfileId,
  ProductionPlan,
  RecoveryAction,
  ReferenceShiftOptima,
  RepairableAssetKey,
  ShiftDecisions,
  ShiftResult,
} from "../domain/types.ts";
import {
  createLearningComponent,
  evaluateFormulaInput,
  type LearningComponentOptions,
  type LearningComponentState,
  type LearningFeedback,
} from "../learning/index.ts";
import { applyShift, simulateShiftExecution } from "../transitions/shift.ts";

export type StationId = "diesel" | "lagrange" | "simplex" | "dp";

export interface ShiftHistoryEntry {
  shiftNumber: number;
  result: ShiftResult;
  diffs: string[];
  auditTrail: AlgorithmStepAudit[];
}

export interface PreparedShiftSimulation {
  decisions: ShiftDecisions;
  result: ShiftResult;
  auditTrail: AlgorithmStepAudit[];
}

export interface GameSession {
  profileId: MissionProfileId;
  state: GridState;
  activeStation: StationId;
  switches: LineSwitchSet;
  batteryDelta: number;
  batteryConfirmed: boolean;

  dieselSetupConfirmed: boolean;
  dieselSession: BrokenLinesSession;
  dieselSuboptimalLoad: number | null;
  rawDieselParams: {
    lower: number;
    upper: number;
    lipschitz: number;
    epsilon: number;
  } | null;

  lagrangeSession: LagrangeSession;
  allocation: EnergyAllocation | null;

  simplexSetupConfirmed: boolean;
  simplexSession: SimplexSession;
  simplexSelection: {
    objC: number;
    objP: number;
    hasCable: boolean;
    hasEnergy: boolean;
    hasMetal: boolean;
    hasComp: boolean;
    hasWater: boolean;
  } | null;
  productionPlan: ProductionPlan | null;

  dpSetupConfirmed: boolean;
  dpResult: DpResult<GridState, RecoveryAction>;
  dpSession: DpLearningSession<GridState>;
  recoveryAction: RecoveryAction;
  dpChoiceConfirmed: boolean;

  waveState: WaveManagerState;
  staleStations: Partial<Record<StationId, boolean>>;
  auditTrail: AlgorithmStepAudit[];
  history: ShiftHistoryEntry[];
  reportTotals: ReportTotals;
  learning: Record<StationId, LearningComponentState<StationId, null>>;
  lastFeedback: LearningFeedback;
  shiftDiffs: string[];
}

export interface ReportTotals {
  evaluatedShifts: number;
  efficiencySum: number;
  stationSums: Record<StationId, number>;
}

const EMPTY_REPORT_TOTALS: ReportTotals = {
  evaluatedShifts: 0,
  efficiencySum: 0,
  stationSums: { diesel: 0, lagrange: 0, simplex: 0, dp: 0 },
};

interface SessionStart {
  state?: GridState;
  history?: ShiftHistoryEntry[];
  shiftDiffs?: string[];
  learning?: GameSession["learning"];
  previousWaveId?: string;
  profileId?: MissionProfileId;
  seed?: number;
  reportTotals?: ReportTotals;
}

export function getSessionConfig(session: GameSession): MissionConfig {
  return session.waveState.effectiveConfig;
}

const recoveryNames: Record<string, string> = {
  repair: "Ремонт линии Б1–Б2",
  inverter: "Солнечный инвертор",
  battery: "Аккумуляторный модуль",
  greenhouse: "Автономная теплица",
  purifier: "Водоочиститель",
  wait: "Отложить строительство",
};

function makeLearnerOptions(station: StationId): LearningComponentOptions<StationId, null> {
  return {
    initialStep: station,
    initialData: null,
    hints: {},
    evaluate: () => ({ accepted: true, message: "Записано." }),
    confirm: () => ({ accepted: true, message: "Записано." }),
    resetData: () => null,
  };
}

function parseFlex(raw: string, vars: Record<string, number> = {}): { value: number; valid: boolean; raw: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: 0, valid: false, raw: "" };
  const parsed = evaluateFormulaInput(trimmed, vars);
  if (!parsed.ok || !Number.isFinite(parsed.value)) {
    return { value: 0, valid: false, raw: trimmed };
  }
  return { value: parsed.value, valid: true, raw: trimmed };
}

function upsertAudit(trail: AlgorithmStepAudit[], entry: AlgorithmStepAudit): AlgorithmStepAudit[] {
  const idx = trail.findIndex((item) => item.station === entry.station && item.stepLabel === entry.stepLabel);
  if (idx === -1) return [...trail, entry];
  const next = [...trail];
  next[idx] = entry;
  return next;
}

function appendAudit(trail: AlgorithmStepAudit[], entry: AlgorithmStepAudit): AlgorithmStepAudit[] {
  return [...trail, entry];
}

function clearStationAudit(trail: AlgorithmStepAudit[], station: StationId): AlgorithmStepAudit[] {
  return trail.filter((item) => item.station !== station);
}

function neutralFeedback(title: string, message: string): LearningFeedback {
  return {
    kind: "accepted",
    title,
    message,
    revealsAnswer: false,
  };
}

export function getActiveDieselLoad(session: GameSession): number | null {
  if (session.dieselSuboptimalLoad !== null) return session.dieselSuboptimalLoad;
  if (session.dieselSession.samples.length > 0 && session.dieselSession.best) {
    return session.dieselSession.best.x;
  }
  return null;
}

export function getEffectiveEnergyBudget(session: GameSession): number {
  const cfg = getSessionConfig(session);
  const load = getActiveDieselLoad(session) ?? 0;
  const dieselEnergy = session.state.assets.dieselDamaged
    ? 0
    : cfg.diesel.baseEnergy + cfg.diesel.energyPerLoad * load;
  const solarEnergy = getSolarEnergy(session.state, cfg);
  return dieselEnergy + solarEnergy - (session.batteryConfirmed ? session.batteryDelta : 0);
}

export function getWorkshopEnergyForSimplex(session: GameSession): number {
  if (!session.switches.workshop || !session.allocation) return 0;
  return session.allocation.workshop;
}

export function createGameSession({
  state,
  history = [],
  shiftDiffs = [],
  learning: preservedLearning,
  previousWaveId,
  profileId = DEFAULT_PROFILE_ID,
  seed = Math.floor(Math.random() * 0x100000000),
  reportTotals = EMPTY_REPORT_TOTALS,
}: SessionStart = {}): GameSession {
  const baseConfig = profileId === "endurance"
    ? createEnduranceConfig(seed, state?.completedShifts ?? 0)
    : getMissionProfile(profileId);
  const effectiveInitialState = state ?? createInitialGridState(baseConfig);
  const waveState = createWaveManagerState(effectiveInitialState.completedShifts, previousWaveId, baseConfig);
  const cfg = waveState.effectiveConfig;
  const interval = getDieselInterval(effectiveInitialState, cfg);
  const switches: LineSwitchSet = { ...effectiveInitialState.assets.switches };
  const caps = getEnergyCaps(switches, cfg, effectiveInitialState);
  const dpResult = solveGridDpToEnd(effectiveInitialState, cfg);

  const learning = preservedLearning
    ? preservedLearning
    : ({
        diesel: createLearningComponent(makeLearnerOptions("diesel")),
        lagrange: createLearningComponent(makeLearnerOptions("lagrange")),
        simplex: createLearningComponent(makeLearnerOptions("simplex")),
        dp: createLearningComponent(makeLearnerOptions("dp")),
      } satisfies Record<StationId, LearningComponentState<StationId, null>>);

  const dieselSession = createBrokenLinesSession(interval.minimum, interval.maximum, cfg.diesel);

  return {
    profileId,
    state: effectiveInitialState,
    activeStation: "diesel",
    switches,
    batteryDelta: 0,
    batteryConfirmed: false,
    dieselSetupConfirmed: false,
    dieselSession,
    dieselSuboptimalLoad: null,
    rawDieselParams: null,
    lagrangeSession: createLagrangeSession(
      getSolarEnergy(effectiveInitialState, cfg),
      [caps.residential, caps.pump, caps.workshop],
      cfg.lagrange.weights,
    ),
    allocation: null,
    simplexSetupConfirmed: false,
    simplexSession: createSimplexSession(createProductionSimplexProblem(effectiveInitialState, 0, cfg)),
    simplexSelection: null,
    productionPlan: null,
    dpSetupConfirmed: false,
    dpResult,
    dpSession: createGridDpLearningSession(dpResult),
    recoveryAction: null,
    dpChoiceConfirmed: false,
    waveState,
    staleStations: {},
    auditTrail: [],
    history,
    reportTotals,
    learning,
    lastFeedback: neutralFeedback(
      `Смена ${effectiveInitialState.completedShifts + 1} · ${waveState.sessionWave.title}`,
      waveState.sessionWave.description,
    ),
    shiftDiffs,
  };
}

export function triggerDynamicSurge(session: GameSession): { session: GameSession; triggered: boolean } {
  const { endurance } = getSessionConfig(session);
  const baseConfig = endurance
    ? createEnduranceConfig(endurance.seed, session.state.completedShifts)
    : getMissionProfile(session.profileId);
  if (session.waveState.surgeChecked || !isSurgeScheduled(baseConfig)) return { session, triggered: false };
  const res = tryPickSolvableSurge(
    session.state,
    session.waveState,
    (candidateState, candidateCfg) => solveGridDpToEnd(candidateState, candidateCfg).feasible,
    baseConfig,
  );
  if (!res || !res.nextWaveState.surgeEvent) {
    return { session: { ...session, waveState: { ...session.waveState, surgeChecked: true } }, triggered: false };
  }

  const surge = res.nextWaveState.surgeEvent;
  const cfg = res.nextWaveState.effectiveConfig;
  const nextStale: Partial<Record<StationId, boolean>> = { ...session.staleStations };
  if (
    (surge.dieselMaxLoad !== undefined || surge.solarDelta !== undefined || surge.fuelShockDelta !== undefined) &&
    (getActiveDieselLoad(session) !== null || session.dieselSetupConfirmed)
  ) {
    nextStale.diesel = true;
  }
  if (
    session.allocation !== null ||
    session.lagrangeSession.phase !== "lagrangian"
  ) {
    nextStale.lagrange = true;
  }
  if (session.productionPlan !== null || session.simplexSetupConfirmed) {
    nextStale.simplex = true;
  }
  if (session.dpChoiceConfirmed || session.dpSetupConfirmed) {
    nextStale.dp = true;
  }

  const nextDpResult = solveGridDpToEnd(res.nextState, cfg);
  const nextDpSession = createGridDpLearningSession(nextDpResult);

  return {
    triggered: true,
    session: {
      ...session,
      state: res.nextState,
      waveState: res.nextWaveState,
      staleStations: nextStale,
      dpResult: nextDpResult,
      dpSession: nextDpSession,
      lastFeedback: neutralFeedback(
        `⚡ Событие среды: ${surge.title}`,
        surge.description,
      ),
    },
  };
}

export function setActiveStation(session: GameSession, station: StationId): GameSession {
  return { ...session, activeStation: station };
}

export function resetCurrentStation(session: GameSession): GameSession {
  const station = session.activeStation;
  const cfg = getSessionConfig(session);
  const auditTrail = clearStationAudit(session.auditTrail, station);
  const nextStale = { ...session.staleStations, [station]: false };
  const fb = neutralFeedback("Параметры сброшены", "Можете ввести расчёт для этой станции заново.");

  if (station === "diesel") {
    const interval = getDieselInterval(session.state, cfg);
    return {
      ...session,
      batteryDelta: 0,
      batteryConfirmed: false,
      dieselSetupConfirmed: false,
      dieselSession: createBrokenLinesSession(interval.minimum, interval.maximum, cfg.diesel),
      dieselSuboptimalLoad: null,
      rawDieselParams: null,
      staleStations: nextStale,
      auditTrail,
      lastFeedback: fb,
    };
  }
  if (station === "lagrange") {
    const caps = getEnergyCaps(session.switches, cfg, session.state);
    return {
      ...session,
      lagrangeSession: createLagrangeSession(
        getEffectiveEnergyBudget(session),
        [caps.residential, caps.pump, caps.workshop],
        cfg.lagrange.weights,
      ),
      allocation: null,
      staleStations: nextStale,
      auditTrail,
      lastFeedback: fb,
    };
  }
  if (station === "simplex") {
    const workshopEnergy = getWorkshopEnergyForSimplex(session);
    return {
      ...session,
      simplexSetupConfirmed: false,
      simplexSelection: null,
      simplexSession: createSimplexSession(createProductionSimplexProblem(session.state, workshopEnergy, cfg)),
      productionPlan: null,
      staleStations: nextStale,
      auditTrail,
      lastFeedback: fb,
    };
  }
  const dpResult = solveGridDpToEnd(session.state, cfg);
  return {
    ...session,
    dpSetupConfirmed: false,
    dpResult,
    dpSession: createGridDpLearningSession(dpResult),
    recoveryAction: null,
    dpChoiceConfirmed: false,
    staleStations: nextStale,
    auditTrail,
    lastFeedback: fb,
  };
}

export function toggleLineSwitch(session: GameSession, id: LineSwitchId): GameSession {
  const cfg = getSessionConfig(session);
  const nextSwitches: LineSwitchSet = { ...session.switches, [id]: !session.switches[id] };
  const labelMap: Record<LineSwitchId, string> = {
    residential: session.waveState.consumerLabels[0],
    branch: "Ответвление Б1–Б2",
    pump: session.waveState.consumerLabels[1],
    workshop: session.waveState.consumerLabels[2],
  };
  const caps = getEnergyCaps(nextSwitches, cfg, session.state);
  let lagrangeSession = session.lagrangeSession;
  if (lagrangeSession.phase !== "complete") {
    lagrangeSession = createLagrangeSession(
      getEffectiveEnergyBudget(session),
      [caps.residential, caps.pump, caps.workshop],
      cfg.lagrange.weights,
    );
  }

  return {
    ...session,
    switches: nextSwitches,
    lagrangeSession,
    lastFeedback: neutralFeedback(
      `${labelMap[id]}: ${nextSwitches[id] ? "ВКЛ" : "ВЫКЛ"}`,
      "Положение рубильника изменено.",
    ),
  };
}

export function repairDamagedAsset(session: GameSession, key: RepairableAssetKey): GameSession {
  const label = REPAIRABLE_ASSET_LABELS[key];
  if (!session.state.assets[key]) {
    return {
      ...session,
      lastFeedback: neutralFeedback("Ремонт не требуется", `${label} уже в исправном состоянии.`),
    };
  }
  const { cable: needCable, parts: needParts } = FIELD_REPAIR_COST;
  const cfg = getSessionConfig(session);
  if (session.state.cable + cfg.numericTolerance < needCable || session.state.parts + cfg.numericTolerance < needParts) {
    return {
      ...session,
      lastFeedback: {
        kind: "incorrect-step",
        title: "Недостаточно материалов",
        message: `Для ремонта «${label}» нужно ${needCable.toFixed(1)} каб. и ${needParts.toFixed(1)} дет. (сейчас ${session.state.cable.toFixed(2)} / ${session.state.parts.toFixed(2)}).`,
        revealsAnswer: false,
      },
    };
  }

  const nextState = cloneGridState(session.state);
  nextState.cable = Math.max(0, nextState.cable - needCable);
  nextState.parts = Math.max(0, nextState.parts - needParts);
  nextState.assets[key] = false;

  const dpResult = solveGridDpToEnd(nextState, cfg);
  const dpSession = createGridDpLearningSession(dpResult);
  const staleStations: Partial<Record<StationId, boolean>> = { ...session.staleStations };
  if (session.allocation !== null && (key === "residentialDamaged" || key === "pumpDamaged" || key === "workshopDamaged" || key === "substationDamaged")) {
    staleStations.lagrange = true;
  }
  if (session.batteryConfirmed && key === "batteryDamaged") {
    staleStations.diesel = true;
  }
  if (session.productionPlan !== null && key === "workshopDamaged") {
    staleStations.simplex = true;
  }

  return {
    ...session,
    state: nextState,
    dpResult,
    dpSession,
    staleStations,
    lastFeedback: neutralFeedback(
      `Отремонтировано: ${label}`,
      `Списано ${needCable.toFixed(1)} каб. и ${needParts.toFixed(1)} дет. Узел снова готов к работе.`,
    ),
  };
}

export function submitDieselParameters(
  session: GameSession,
  rawLower: string,
  rawUpper: string,
  rawL: string,
  rawEps: string,
): GameSession {
  const cfg = getSessionConfig(session);
  const pLower = parseFlex(rawLower);
  const pUpper = parseFlex(rawUpper);
  const pL = parseFlex(rawL);
  const pEps = parseFlex(rawEps);

  const interval = getDieselInterval(session.state, cfg);
  const boundsMatch =
    pLower.valid &&
    pUpper.valid &&
    Math.abs(pLower.value - interval.minimum) <= 0.01 &&
    Math.abs(pUpper.value - interval.maximum) <= 0.01;
  const minL = cfg.diesel.minLipschitzBound;
  const lOk = pL.valid && pL.value + 1e-6 >= minL && pL.value <= 10;
  const epsOk = pEps.valid && pEps.value > 0 && pEps.value <= 0.25;
  const allValid = pLower.valid && pUpper.valid && pL.valid && pEps.valid;

  const audit = upsertAudit(session.auditTrail, {
    station: "diesel",
    stepLabel: "Постановка метода ломаных",
    playerInput: `x ∈ [${pLower.raw || "∅"}; ${pUpper.raw || "∅"}], L=${pL.raw || "∅"}, ε=${pEps.raw || "∅"}`,
    expectedLogic: `x ∈ [${interval.minimum.toFixed(2)}; ${interval.maximum.toFixed(4)}] (из ограничения топлива 0,2 + 0,8x ≤ F и x ≤ ${cfg.diesel.maxLoad.toFixed(2)}), L ≥ ${minL}, ε ∈ (0; 0,25].`,
    severity: !allValid || !boundsMatch || !lOk ? "error" : !epsOk ? "suboptimal" : "ok",
    impactSummary:
      !allValid || !boundsMatch || !lOk
        ? "Неверно заданные границы или слишком малая константа Липшица искажают поиск минимума потерь и допускают работу за пределом топлива."
        : "Интервал и константа Липшица заданы корректно.",
  });

  const safeLo = pLower.value;
  const safeHi = Math.max(safeLo + 0.01, pUpper.value);
  const safeL = Math.max(0.05, pL.value);
  const safeEps = Math.max(0.001, pEps.value);
  const dieselSession = createBrokenLinesSession(safeLo, safeHi, {
    ...cfg.diesel,
    lipschitzBound: safeL,
    searchTolerance: safeEps,
  });

  return {
    ...session,
    dieselSetupConfirmed: true,
    dieselSession,
    dieselSuboptimalLoad: null,
    staleStations: { ...session.staleStations, diesel: false },
    rawDieselParams: {
      lower: pLower.value,
      upper: pUpper.value,
      lipschitz: pL.value,
      epsilon: pEps.value,
    },
    auditTrail: audit,
    lastFeedback: neutralFeedback("Параметры записаны", "Теперь вы можете выполнять замеры C(x) и задать рабочую нагрузку дизеля."),
  };
}

export function submitDieselSample(session: GameSession, rawX: string, rawVal: string): GameSession {
  const px = parseFlex(rawX);
  const pv = parseFlex(rawVal, { x: px.value });
  const expectedCost = dieselCost(px.value);
  const matchesCurve = px.valid && pv.valid && Math.abs(pv.value - expectedCost) <= 0.005;
  const inBracket =
    px.value >= session.dieselSession.interval.lower - 1e-6 &&
    px.value <= session.dieselSession.interval.upper + 1e-6;

  const audit = appendAudit(session.auditTrail, {
    station: "diesel",
    stepLabel: `Замер #${session.dieselSession.samples.length + 1}`,
    playerInput: `x = ${px.raw || "∅"} (${px.value.toFixed(4)}), C(x) = ${pv.raw || "∅"} (${pv.value.toFixed(4)})`,
    expectedLogic: `Точное значение функции потерь в точке x=${px.value.toFixed(4)} равно C(x) = ${expectedCost.toFixed(4)} на отрезке [${session.dieselSession.interval.lower.toFixed(2)}; ${session.dieselSession.interval.upper.toFixed(4)}].`,
    severity: px.valid && pv.valid && matchesCurve && inBracket ? "ok" : "error",
    impactSummary:
      px.valid && pv.valid && matchesCurve && inBracket
        ? "Точка замера рассчитана верно."
        : "Ошибка в вычислении C(x) или выход за интервал исказили нижнюю ломаную ℓ(x).",
  });

  const nextSamples = [...session.dieselSession.samples, { x: px.value, value: pv.value }].sort(
    (a, b) => a.x - b.x,
  );
  const best = nextSamples.reduce(
    (minPt, pt) => (!minPt || pt.value < minPt.value ? pt : minPt),
    session.dieselSession.best,
  );
  const L = session.dieselSession.lipschitzBound;
  let minEnvelope = Number.POSITIVE_INFINITY;
  for (let i = 0; i < nextSamples.length - 1; i += 1) {
    const a = nextSamples[i]!;
    const b = nextSamples[i + 1]!;
    const v = 0.5 * (a.value + b.value) - 0.5 * L * (b.x - a.x);
    if (v < minEnvelope) minEnvelope = v;
  }
  const gap = best && Number.isFinite(minEnvelope) ? Math.max(0, best.value - minEnvelope) : Number.POSITIVE_INFINITY;
  const converged = Number.isFinite(gap) && gap <= session.dieselSession.tolerance;

  const nextDiesel: BrokenLinesSession = {
    ...session.dieselSession,
    samples: nextSamples,
    best,
    optimalityGap: gap,
    iteration: session.dieselSession.iteration + 1,
    status: converged ? "converged" : "running",
  };

  return {
    ...session,
    dieselSession: nextDiesel,
    auditTrail: audit,
    lastFeedback: neutralFeedback("Замер записан", `Точка x = ${px.value.toFixed(4)} добавлена в журнал замеров.`),
  };
}

export function applySuboptimalDiesel(session: GameSession, rawX: string): GameSession {
  const cfg = getSessionConfig(session);
  const px = parseFlex(rawX);
  const interval = getDieselInterval(session.state, cfg);
  const opt = solveBrokenLinesToEnd(interval.minimum, interval.maximum, cfg.diesel);
  const optX = opt.best?.x ?? interval.minimum;
  const inFuel = px.valid && px.value >= interval.minimum - 1e-6 && px.value <= interval.maximum + BALANCE_CONFIG.tolerances.fuelOverburnGrace;
  const costRatio = dieselCost(optX) / Math.max(dieselCost(optX), dieselCost(px.value));
  const okWithinThreshold = inFuel && costRatio >= BALANCE_CONFIG.thresholds.dieselMinEfficiency;

  const audit = upsertAudit(session.auditTrail, {
    station: "diesel",
    stepLabel: "Рабочая нагрузка дизеля x",
    playerInput: `x = ${px.raw || "∅"} (${px.value.toFixed(4)})`,
    expectedLogic: `По методу Пиявского–Шуберта минимум потерь на [${interval.minimum.toFixed(2)}; ${interval.maximum.toFixed(4)}] достигается при x* ≈ ${optX.toFixed(3)} (порог эффективности ≥ ${(BALANCE_CONFIG.thresholds.dieselMinEfficiency * 100).toFixed(0)}%).`,
    severity: !inFuel || !px.valid ? "error" : okWithinThreshold ? "ok" : "suboptimal",
    impactSummary:
      !inFuel || !px.valid
        ? "Нагрузка выходит за физический предел [0; x_max] — это ведёт к перегреву, сухому ходу или взрыву генератора."
        : okWithinThreshold
          ? "Режим укладывается в допустимый порог эффективности."
          : "Эффективность ниже порога — заметный перерасход топлива и вибрация.",
  });

  return {
    ...session,
    dieselSuboptimalLoad: px.value,
    staleStations: { ...session.staleStations, diesel: false },
    auditTrail: audit,
    lastFeedback: neutralFeedback("Нагрузка зафиксирована", `Выставлена нагрузка дизеля x = ${px.value.toFixed(4)}.`),
  };
}

export function submitBatteryDelta(session: GameSession, rawDelta: string): GameSession {
  const cfg = getSessionConfig(session);
  const parsed = parseFlex(rawDelta);
  const bounds = getBatteryDeltaBounds(session.state, cfg);
  const within = parsed.valid && parsed.value >= bounds.minDelta - 1e-6 && parsed.value <= bounds.maxDelta + 1e-6;

  const audit = upsertAudit(session.auditTrail, {
    station: "diesel",
    stepLabel: "Режим накопителя ΔB",
    playerInput: `ΔB = ${parsed.raw || "∅"} (${parsed.value.toFixed(2)})`,
    expectedLogic: `Допустимый диапазон за смену [${bounds.minDelta.toFixed(2)}; +${bounds.maxDelta.toFixed(2)}] при текущем заряде ${session.state.batteryCharge.toFixed(2)}/${session.state.batteryCapacity.toFixed(1)}.`,
    severity: within ? "ok" : "error",
    impactSummary: within
      ? "Изменение заряда укладывается в пределы накопителя."
      : "Выход за пределы заряда/разряда приводит к пробою контроллера и отказу батареи в смене.",
  });

  return {
    ...session,
    batteryDelta: parsed.value,
    batteryConfirmed: true,
    staleStations: { ...session.staleStations, diesel: false },
    auditTrail: audit,
    lastFeedback: neutralFeedback("ΔB зафиксировано", `Задано изменение заряда батареи ΔB = ${parsed.value.toFixed(2)}.`),
  };
}

export function submitLagrangeStep(session: GameSession, formData: FormData): GameSession {
  const cfg = getSessionConfig(session);
  const weights = cfg.lagrange.weights;
  const val = (key: string) => String(formData.get(key) ?? "").trim();
  const phase = session.lagrangeSession.phase;
  const caps = getEnergyCaps(session.switches, cfg, session.state);

  if (phase === "lagrangian") {
    const sign = val("sign");
    const constraint = val("constraint");
    const ok = sign === "minus" && constraint === "sum-minus-energy";
    const audit = upsertAudit(session.auditTrail, {
      station: "lagrange",
      stepLabel: "Шаг 1/4: Функция Лагранжа",
      playerInput: `знак=${sign || "не выбрано"}, скобка=${constraint || "не выбрано"}`,
      expectedLogic: "Для задачи максимизации U(e) при Σe ≤ E используется L(e, λ) = U(e) − λ(Σeᵢ − E).",
      severity: ok ? "ok" : "error",
      impactSummary: ok
        ? "Функция Лагранжа записана верно."
        : "Неверный знак или скобка меняют знак множителя λ и нарушают условия ККТ.",
    });
    return {
      ...session,
      lagrangeSession: { ...session.lagrangeSession, phase: "derivatives" },
      auditTrail: audit,
      lastFeedback: neutralFeedback("Шаг 1/4 записан", "Перейдите к условиям стационарности."),
    };
  }

  if (phase === "derivatives") {
    const rawNums = val("numerators");
    const parts = rawNums.split(/[;,\s]+/).filter(Boolean).map((s) => parseFlex(s));
    const offset = parseFlex(val("offset"));
    const power = parseFlex(val("power"));
    const coeff = parseFlex(val("coefficient"));
    const expNums = [
      caps.residential > 0 ? weights[0] : 0,
      caps.pump > 0 ? weights[1] : 0,
      caps.workshop > 0 ? weights[2] : 0,
    ];
    const ok =
      parts.length === 3 &&
      parts.every((p, i) => p.valid && Math.abs(p.value - expNums[i]!) <= 1e-4) &&
      offset.valid && Math.abs(offset.value - 1) <= 1e-4 &&
      power.valid && Math.abs(power.value - 1) <= 1e-4 &&
      coeff.valid && Math.abs(coeff.value - 1) <= 1e-4;

    const audit = upsertAudit(session.auditTrail, {
      station: "lagrange",
      stepLabel: "Шаг 2/4: Стационарность",
      playerInput: `веса=[${rawNums || "∅"}], сдвиг=${offset.raw || "∅"}, степень=${power.raw || "∅"}, k_λ=${coeff.raw || "∅"}`,
      expectedLogic: `∂L/∂eᵢ = wᵢ/(1 + eᵢ)¹ − 1·λ = 0 при текущих весах [${expNums.join(", ")}] (0 для выключенной линии).`,
      severity: ok ? "ok" : "error",
      impactSummary: ok
        ? "Условия стационарности составлены точно."
        : "Некорректная производная искажает последующий расчёт λ и долей мощности.",
    });
    return {
      ...session,
      lagrangeSession: { ...session.lagrangeSession, phase: "lambda" },
      auditTrail: audit,
      lastFeedback: neutralFeedback("Шаг 2/4 записан", "Перейдите к нахождению множителя λ."),
    };
  }

  if (phase === "lambda") {
    const pl = parseFlex(val("lambda"));
    const budget = getEffectiveEnergyBudget(session);
    const opt = solveLagrangeToEnd(Math.max(0, budget), weights, [
      caps.residential,
      caps.pump,
      caps.workshop,
    ]);
    const ok = pl.valid && Math.abs(pl.value - opt.lambda) <= 0.04;
    const audit = upsertAudit(session.auditTrail, {
      station: "lagrange",
      stepLabel: "Шаг 3/4: Множитель λ",
      playerInput: `λ = ${pl.raw || "∅"} (${pl.value.toFixed(4)})`,
      expectedLogic: `При бюджете E=${Math.max(0, budget).toFixed(3)} и активных лимитах [${caps.residential}, ${caps.pump}, ${caps.workshop}] баланс даёт λ* = ${opt.lambda.toFixed(4)}.`,
      severity: ok ? "ok" : "error",
      impactSummary: ok
        ? "Множитель Лагранжа найден верно."
        : "Ошибка в λ сдвигает распределение eᵢ и ведёт к недогрузу или перегрузке сети.",
    });
    return {
      ...session,
      lagrangeSession: { ...session.lagrangeSession, phase: "allocation" },
      auditTrail: audit,
      lastFeedback: neutralFeedback("Шаг 3/4 записан", "Вычислите распределение (e_r, e_p, e_w)."),
    };
  }

  const pr = parseFlex(val("residential"));
  const pp = parseFlex(val("pump"));
  const pw = parseFlex(val("workshop"));
  return applyAllocationWithAudit(session, {
    residential: pr.value,
    pump: pp.value,
    workshop: pw.value,
  }, pr.valid && pp.valid && pw.valid);
}

export function submitLagrangeDirect(session: GameSession, formData: FormData): GameSession {
  const pr = parseFlex(String(formData.get("residential") ?? ""));
  const pp = parseFlex(String(formData.get("pump") ?? ""));
  const pw = parseFlex(String(formData.get("workshop") ?? ""));
  return applyAllocationWithAudit(session, {
    residential: pr.value,
    pump: pp.value,
    workshop: pw.value,
  }, pr.valid && pp.valid && pw.valid);
}

function applyAllocationWithAudit(
  session: GameSession,
  alloc: EnergyAllocation,
  allValid: boolean,
): GameSession {
  const cfg = getSessionConfig(session);
  const weights = cfg.lagrange.weights;
  const budget = getEffectiveEnergyBudget(session);
  const caps = getEnergyCaps(session.switches, cfg, session.state);
  const opt = solveLagrangeToEnd(Math.max(0, budget), weights, [
    caps.residential,
    caps.pump,
    caps.workshop,
  ]);
  const sum = alloc.residential + alloc.pump + alloc.workshop;
  const nonNeg = alloc.residential >= -1e-6 && alloc.pump >= -1e-6 && alloc.workshop >= -1e-6;
  const withinCaps =
    alloc.residential <= caps.residential + Math.max(BALANCE_CONFIG.tolerances.lineCapGraceAbs, caps.residential * BALANCE_CONFIG.tolerances.lineCapGraceFraction) &&
    alloc.pump <= caps.pump + Math.max(BALANCE_CONFIG.tolerances.lineCapGraceAbs, caps.pump * BALANCE_CONFIG.tolerances.lineCapGraceFraction) &&
    alloc.workshop <= caps.workshop + Math.max(BALANCE_CONFIG.tolerances.lineCapGraceAbs, caps.workshop * BALANCE_CONFIG.tolerances.lineCapGraceFraction);
  const withinBudget =
    sum <=
    Math.max(0, budget) +
      Math.max(BALANCE_CONFIG.tolerances.gridOverloadGraceAbs, Math.max(0, budget) * BALANCE_CONFIG.tolerances.gridOverloadGraceFraction);
  const feasible = allValid && nonNeg && withinCaps && withinBudget;
  const util =
    nonNeg
      ? weights[0] * Math.log1p(Math.min(caps.residential, alloc.residential)) +
        weights[1] * Math.log1p(Math.min(caps.pump, alloc.pump)) +
        weights[2] * Math.log1p(Math.min(caps.workshop, alloc.workshop))
      : 0;
  const meetsThreshold =
    feasible && (opt.utility <= 0 || util / opt.utility >= BALANCE_CONFIG.thresholds.lagrangeMinEfficiency);

  const audit = upsertAudit(session.auditTrail, {
    station: "lagrange",
    stepLabel: "Шаг 4/4: Распределение мощности (e_r, e_p, e_w)",
    playerInput: `дома=${alloc.residential.toFixed(2)}, насос=${alloc.pump.toFixed(2)}, цех=${alloc.workshop.toFixed(2)} (Σ=${sum.toFixed(2)})`,
    expectedLogic: `Оптимум ККТ при E=${Math.max(0, budget).toFixed(3)} и весах [${weights.join(", ")}]: e_r=${opt.allocation.residential.toFixed(2)}, e_p=${opt.allocation.pump.toFixed(2)}, e_w=${opt.allocation.workshop.toFixed(2)} (порог ≥ ${(BALANCE_CONFIG.thresholds.lagrangeMinEfficiency * 100).toFixed(0)}%).`,
    severity: !feasible ? "error" : meetsThreshold ? "ok" : "suboptimal",
    impactSummary: !feasible
      ? "Существенно нарушены пределы линий, отключённых рубильников или общий бюджет E — возможна перегрузка или блэкаут."
      : meetsThreshold
        ? "Распределение укладывается в допустимый порог эффективности."
        : "Эффективность ниже порога — возможен дефицит воды, тепла или энергии цеха.",
  });

  return {
    ...session,
    lagrangeSession: {
      ...session.lagrangeSession,
      phase: "complete",
      completion: feasible ? (meetsThreshold ? "optimal" : "feasible-suboptimal") : "incomplete",
    },
    allocation: alloc,
    staleStations: { ...session.staleStations, lagrange: false },
    auditTrail: audit,
    lastFeedback: neutralFeedback(
      "Распределение зафиксировано",
      `Дома: ${alloc.residential.toFixed(2)}, Насос: ${alloc.pump.toFixed(2)}, Цех: ${alloc.workshop.toFixed(2)}.`,
    ),
  };
}

function buildCustomSimplexProblem(
  state: GridState,
  workshopEnergy: number,
  objC: number,
  objP: number,
  flags: { hasCable: boolean; hasEnergy: boolean; hasMetal: boolean; hasComp: boolean; hasWater: boolean },
  cfg: MissionConfig = MISSION_CONFIG,
): SimplexProblem {
  const { production } = cfg;
  const constraints: SimplexProblem["constraints"][number][] = [];
  if (flags.hasCable) constraints.push({ name: "Лимит кабеля", coefficients: [1, 0], bound: production.cableMax });
  if (flags.hasEnergy) constraints.push({ name: "Энергия цеха", coefficients: [1, 1], bound: Math.max(0, workshopEnergy) });
  if (flags.hasMetal) {
    constraints.push({
      name: "Металл",
      coefficients: [production.metalPerCable, production.metalPerPart],
      bound: state.metal,
    });
  }
  if (flags.hasComp) {
    constraints.push({
      name: "Компоненты",
      coefficients: [production.componentsPerCable, production.componentsPerPart],
      bound: state.components,
    });
  }
  if (flags.hasWater) {
    constraints.push({
      name: "Вода W_t ≥ 1,5",
      coefficients: [0, 0],
      bound: Math.max(0, state.water),
    });
  }
  if (constraints.length === 0) {
    constraints.push({ name: "Нет ограничений", coefficients: [0, 0], bound: 0 });
  }
  return {
    variableNames: ["c", "p"],
    objective: [objC, objP],
    constraints,
  };
}

export function confirmSimplexSetup(session: GameSession, formData: FormData): GameSession {
  const cfg = getSessionConfig(session);
  const wC = parseFlex(String(formData.get("objC") ?? ""));
  const wP = parseFlex(String(formData.get("objP") ?? ""));
  const hasCable = formData.get("c_cable") === "on";
  const hasEnergy = formData.get("c_energy") === "on";
  const hasMetal = formData.get("c_metal") === "on";
  const hasComp = formData.get("c_comp") === "on";
  const hasWater = formData.get("c_water") === "on";

  const exactModel =
    wC.valid &&
    wP.valid &&
    Math.abs(wC.value - cfg.production.cableObjectiveWeight) <= 1e-4 &&
    Math.abs(wP.value - cfg.production.partsObjectiveWeight) <= 1e-4 &&
    hasCable &&
    hasEnergy &&
    hasMetal &&
    hasComp &&
    !hasWater;

  const missing: string[] = [];
  if (!hasCable) missing.push(`c ≤ ${cfg.production.cableMax}`);
  if (!hasEnergy) missing.push("c + p ≤ e_w");
  if (!hasMetal) missing.push("2c + p ≤ M_t");
  if (!hasComp) missing.push("c + 2p ≤ K_t");

  const audit = upsertAudit(session.auditTrail, {
    station: "simplex",
    stepLabel: "Шаг 1: Постановка задачи ЛП",
    playerInput: `Z = ${wC.value}c + ${wP.value}p; отм.: ${[hasCable && "кабель", hasEnergy && "энергия", hasMetal && "металл", hasComp && "компоненты", hasWater && "вода(лишн.)"].filter(Boolean).join(", ") || "нет"}`,
    expectedLogic: `Z = ${cfg.production.cableObjectiveWeight}c + ${cfg.production.partsObjectiveWeight}p при 4 ограничениях: c ≤ ${cfg.production.cableMax}, c + p ≤ e_w, 2c + p ≤ M_t, c + 2p ≤ K_t (норма воды не относится к цеху).`,
    severity: exactModel ? "ok" : missing.length > 0 || !wC.valid || !wP.valid || Math.abs(wC.value - 5) > 1e-4 || Math.abs(wP.value - 4) > 1e-4 ? "error" : "suboptimal",
    impactSummary: exactModel
      ? "Линейная программа сформулирована точно."
      : "Пропущенные ограничения или неверные коэффициенты ведут к невыполнимому плану выпуска и поломке станков.",
  });

  const workshopEnergy = getWorkshopEnergyForSimplex(session);
  const problem = buildCustomSimplexProblem(
    session.state,
    workshopEnergy,
    wC.value,
    wP.value,
    {
      hasCable,
      hasEnergy,
      hasMetal,
      hasComp,
      hasWater,
    },
    cfg,
  );

  return {
    ...session,
    simplexSetupConfirmed: true,
    simplexSelection: {
      objC: wC.value,
      objP: wP.value,
      hasCable,
      hasEnergy,
      hasMetal,
      hasComp,
      hasWater,
    },
    simplexSession: createSimplexSession(problem),
    auditTrail: audit,
    lastFeedback: neutralFeedback("Таблица построена", "Выполняйте шаги pivot или утвердите план выпуска."),
  };
}

export function submitSimplexPivot(session: GameSession, formData: FormData): GameSession {
  const pCol = parseFlex(String(formData.get("column") ?? ""));
  const pRow = parseFlex(String(formData.get("row") ?? ""));
  const pPivot = parseFlex(String(formData.get("pivot") ?? ""));

  const col = Math.round(pCol.value);
  const row = Math.round(pRow.value);
  const sim = session.simplexSession;
  const numRows = Math.max(0, sim.tableau.length - 1);
  const totalCols = sim.variableNames.length;
  const cellVal = sim.tableau[row]?.[col];
  const canGauss =
    pCol.valid &&
    pRow.valid &&
    row >= 0 &&
    row < numRows &&
    col >= 0 &&
    col < totalCols &&
    cellVal !== undefined &&
    Math.abs(cellVal) > 1e-9;

  const expected = getNextPivot(sim);
  const matchesTableVal = pPivot.valid && cellVal !== undefined && Math.abs(cellVal - pPivot.value) <= 0.02;
  const matchesSimplexRule =
    expected.kind === "pivot" &&
    col === expected.enteringColumn &&
    row === expected.leavingRow &&
    matchesTableVal;

  const audit = appendAudit(session.auditTrail, {
    station: "simplex",
    stepLabel: `Pivot #${sim.iteration + 1}`,
    playerInput: `строка=${pRow.raw || "∅"}, столбец=${pCol.raw || "∅"}, эл-т=${pPivot.raw || "∅"}`,
    expectedLogic:
      expected.kind === "pivot"
        ? `Ожидался столбец ${expected.enteringColumn} (наиболее отриц. Z), строка ${expected.leavingRow} (min b/a) и элемент ${expected.pivotElement.toFixed(3)}.`
        : "Таблица уже находится в оптимальном виде (все оценки в строке Z ≥ 0).",
    severity: matchesSimplexRule ? "ok" : "error",
    impactSummary: matchesSimplexRule
      ? "Шаг симплекс-метода выполнен верно."
      : !canGauss
        ? "Указан нулевой или несуществующий элемент таблицы — шаг не пересчитал базис."
        : "Нарушен выбор входящего столбца или тест отношений b/a — базис смещён в неоптимальную или недопустимую вершину.",
  });

  let nextSim = sim;
  if (canGauss) {
    const tableau = sim.tableau.map((r) => [...r]);
    const piv = tableau[row]![col]!;
    for (let c = 0; c <= totalCols; c += 1) {
      tableau[row]![c] = tableau[row]![c]! / piv;
    }
    for (let r = 0; r < tableau.length; r += 1) {
      if (r === row) continue;
      const factor = tableau[r]![col]!;
      if (Math.abs(factor) <= 1e-12) continue;
      for (let c = 0; c <= totalCols; c += 1) {
        tableau[r]![c] = tableau[r]![c]! - factor * tableau[row]![c]!;
      }
    }
    const basis = [...sim.basis];
    basis[row] = col;
    const zRow = tableau[tableau.length - 1] ?? [];
    const optimal = zRow.slice(0, totalCols).every((v) => v >= -1e-6);
    nextSim = {
      ...sim,
      tableau,
      basis,
      iteration: sim.iteration + 1,
      status: optimal ? "optimal" : "ready",
    };
  }

  return {
    ...session,
    simplexSession: nextSim,
    auditTrail: audit,
    lastFeedback: neutralFeedback(
      "Шаг выполнен",
      canGauss ? "Симплекс-таблица пересчитана." : "Координаты шага записаны.",
    ),
  };
}

export function submitProductionPlan(session: GameSession, formData: FormData): GameSession {
  const cfg = getSessionConfig(session);
  const pc = parseFlex(String(formData.get("cable") ?? ""));
  const pp = parseFlex(String(formData.get("parts") ?? ""));
  const candidate: ProductionPlan = { cable: pc.value, parts: pp.value };
  const workshopEnergy = getWorkshopEnergyForSimplex(session);

  const solvedRef = solveSimplexToEnd(createProductionSimplexProblem(session.state, Math.max(0, workshopEnergy), cfg));
  const refSol = getSimplexSolution(solvedRef);
  const optC = refSol?.originalVariables[0] ?? 0;
  const optP = refSol?.originalVariables[1] ?? 0;

  const cableMax = getCableMaxLimit(session.state, cfg);
  const feasible =
    pc.valid &&
    pp.valid &&
    candidate.cable >= -1e-6 &&
    candidate.parts >= -1e-6 &&
    candidate.cable <= cableMax + BALANCE_CONFIG.tolerances.productionConstraintGrace &&
    candidate.cable + candidate.parts <= Math.max(0, workshopEnergy) + BALANCE_CONFIG.tolerances.productionConstraintGrace &&
    2 * candidate.cable + candidate.parts <= session.state.metal + BALANCE_CONFIG.tolerances.productionConstraintGrace &&
    candidate.cable + 2 * candidate.parts <= session.state.components + BALANCE_CONFIG.tolerances.productionConstraintGrace;
  const optZ = refSol?.objectiveValue ?? 0;
  const curZ = 5 * Math.max(0, candidate.cable) + 4 * Math.max(0, candidate.parts);
  const zRatio = optZ > 0 ? curZ / optZ : 1;
  const meetsThreshold = feasible && zRatio >= BALANCE_CONFIG.thresholds.simplexMinEfficiency;

  const audit = upsertAudit(session.auditTrail, {
    station: "simplex",
    stepLabel: "Шаг 3: План выпуска (c, p)",
    playerInput: `кабель c = ${pc.raw || "∅"} (${candidate.cable.toFixed(3)}), детали p = ${pp.raw || "∅"} (${candidate.parts.toFixed(3)})`,
    expectedLogic: `При e_w=${Math.max(0, workshopEnergy).toFixed(3)}, M_t=${session.state.metal.toFixed(1)}, K_t=${session.state.components.toFixed(1)} оптимум симплекса: c* = ${optC.toFixed(3)}, p* = ${optP.toFixed(3)} (порог ≥ ${(BALANCE_CONFIG.thresholds.simplexMinEfficiency * 100).toFixed(0)}%).`,
    severity: !feasible ? "error" : meetsThreshold ? "ok" : "suboptimal",
    impactSummary: !feasible
      ? "План превышает энергию цеха, станок или запасы склада — станки заклинит или сработает урезание выпуска."
      : meetsThreshold
        ? "План выпуска укладывается в допустимый порог эффективности."
        : "Эффективность выпуска ниже порога — материалов может не хватить для этапа 04.",
  });

  return {
    ...session,
    productionPlan: candidate,
    staleStations: { ...session.staleStations, simplex: false },
    auditTrail: audit,
    lastFeedback: neutralFeedback(
      "План выпуска записан",
      `Задано производство: кабель ${candidate.cable.toFixed(3)}, детали ${candidate.parts.toFixed(3)}.`,
    ),
  };
}

export function confirmDpSetup(session: GameSession, formData: FormData): GameSession {
  const cfg = getSessionConfig(session);
  const terminalRule = String(formData.get("terminalRule") ?? "");
  const horizonRule = String(formData.get("horizonRule") ?? "");
  const ok = cfg.endurance
    ? horizonRule === "rolling" && terminalRule === "survival-reserves"
    : terminalRule === "win-2q" && (horizonRule === "full-horizon" || horizonRule === "two-shifts");

  const audit = upsertAudit(session.auditTrail, {
    station: "dp",
    stepLabel: "Шаг 1: Постановка уравнения Беллмана",
    playerInput: `горизонт=${horizonRule || "не выбрано"}, V_T=${terminalRule || "не выбрано"}`,
    expectedLogic: cfg.endurance
      ? `Обратная индукция на ${ENDURANCE_FORECAST_LENGTH} смены. V_T = 2·C_жиз + min(W, 3) + min(F, 1,5) + B для жизнеспособного посёлка, иначе −∞.`
      : `Обратная индукция на весь горизонт T = ${cfg.totalShifts} смены с терминальной оценкой V_T = 2·C_жиз при выполнении целей победы (иначе −∞).`,
    severity: ok ? "ok" : "error",
    impactSummary: ok
      ? "Постановка ДП верна."
      : "Искажённый горизонт или терминальная оценка ведут к близорукому выбору проекта без учёта будущих смен.",
  });

  return {
    ...session,
    dpSetupConfirmed: true,
    auditTrail: audit,
    lastFeedback: neutralFeedback("Постановка ДП записана", "Заполняйте таблицу Беллмана или выберите проект."),
  };
}

export function submitDpRow(session: GameSession, formData: FormData): GameSession {
  const rawVal = String(formData.get("value") ?? "").trim();
  const rawAction = String(formData.get("action") ?? "").trim();
  const row = session.dpSession.rows[session.dpSession.rowIndex];
  if (!row) return session;

  let submittedVal: number | null = null;
  let validSyntax = true;
  if (rawVal !== "" && rawVal !== "-inf" && rawVal !== "-∞" && rawVal !== "−∞") {
    const parsed = evaluateFormulaInput(rawVal);
    if (parsed.ok && Number.isFinite(parsed.value)) {
      submittedVal = parsed.value;
    } else {
      validSyntax = false;
      submittedVal = 0;
    }
  }
  const normalizedAction = rawAction === "__choose__" || rawAction === "" ? null : rawAction;

  const valOk =
    validSyntax &&
    (submittedVal === null
      ? row.expectedValue === null
      : row.expectedValue !== null && Math.abs(submittedVal - row.expectedValue) <= session.dpSession.tolerance);
  const actOk =
    row.expectedValue === null
      ? normalizedAction === null
      : normalizedAction === row.expectedActionKey;

  const audit = appendAudit(session.auditTrail, {
    station: "dp",
    stepLabel: `Строка DP #${session.dpSession.rowIndex + 1} (Смена ${row.stage + 1})`,
    playerInput: `V=${rawVal || "−∞"}, действие=${normalizedAction ? recoveryNames[normalizedAction] ?? normalizedAction : "нет (−∞)"}`,
    expectedLogic: `V_t(S) = ${row.expectedValue === null ? "−∞" : row.expectedValue}, оптимальное действие: ${row.expectedActionKey ? recoveryNames[row.expectedActionKey] ?? row.expectedActionKey : "нет (−∞)"}.`,
    severity: valOk && actOk ? "ok" : "error",
    impactSummary:
      valOk && actOk
        ? "Строка Беллмана вычислена верно."
        : "Неточная оценка Беллмана искажает сравнение проектов между 1-й и 2-й сменой.",
  });

  const nextRowIndex = session.dpSession.rowIndex + 1;
  const complete = nextRowIndex >= session.dpSession.rows.length;
  const nextDp: DpLearningSession<GridState> = {
    ...session.dpSession,
    rowIndex: nextRowIndex,
    attempts: session.dpSession.attempts + 1,
    complete,
    history: [
      ...session.dpSession.history,
      {
        stage: row.stage,
        stateKey: row.stateKey,
        submittedValue: submittedVal,
        submittedActionKey: normalizedAction,
        accepted: true,
      },
    ],
  };

  return {
    ...session,
    dpSession: nextDp,
    auditTrail: audit,
    lastFeedback: neutralFeedback(
      "Строка записана",
      complete ? "Таблица заполнена — выберите проект развития." : `Переход к строке ${nextRowIndex + 1}.`,
    ),
  };
}

export function skipDpToChoice(session: GameSession): GameSession {
  return {
    ...session,
    dpSetupConfirmed: true,
    dpSession: {
      ...session.dpSession,
      rowIndex: session.dpSession.rows.length,
      complete: true,
    },
    lastFeedback: neutralFeedback("Выбор проекта", "Выберите проект развития для текущей смены."),
  };
}

export function selectRecoveryAction(session: GameSession, value: string): GameSession {
  const cfg = getSessionConfig(session);
  const action: RecoveryAction =
    value === "repair" || value === "inverter" || value === "battery" || value === "greenhouse" || value === "purifier"
      ? value
      : null;
  const key = action ?? "wait";
  const optAction = session.dpResult.policy[0]?.action ?? null;
  const prod = session.productionPlan ?? { cable: 0, parts: 0 };
  const availCable = session.state.cable + Math.max(0, prod.cable);
  const availParts = session.state.parts + Math.max(0, prod.parts);

  const cand = session.dpResult.initialNode.candidates.find((c) => c.action === action);
  const optVal = session.dpResult.initialNode.value;
  const dpEff =
    cand?.value !== null && cand?.value !== undefined && optVal && optVal > 0
      ? cand.value / optVal
      : action === optAction
        ? 1
        : 0;

  let severity: AlgorithmStepAudit["severity"] =
    action === optAction || dpEff >= BALANCE_CONFIG.thresholds.dpMinEfficiency ? "ok" : "suboptimal";
  let impact =
    action === optAction
      ? "Выбор соответствует оптимальной политике Беллмана."
      : "Выбор укладывается в порог выживания (возможны небольшие издержки по ресурсам или рейтингу).";

  if (action !== null) {
    const def = cfg.upgrades[action];
    const alreadyDone =
      (action === "repair" && !session.state.assets.branchDamaged) ||
      (action === "inverter" && session.state.assets.inverterUpgraded) ||
      (action === "battery" && session.state.assets.batteryExpanded) ||
      (action === "greenhouse" && session.state.assets.greenhouseBuilt) ||
      (action === "purifier" && session.state.assets.purifierBuilt);
    if (alreadyDone) {
      severity = "error";
      impact = `Объект «${def.name}» уже установлен — ресурсы или время смены потрачены впустую.`;
    } else if (availCable + 1e-6 < def.cableCost || availParts + 1e-6 < def.partsCost) {
      severity = "error";
      impact = `Материалов недостаточно (${availCable.toFixed(2)}/${availParts.toFixed(2)} < ${def.cableCost}/${def.partsCost}) — монтаж сорвётся прямо на площадке!`;
    } else if (action !== optAction && severity !== "ok") {
      severity = "suboptimal";
      impact = `Проект ниже порога эффективности на горизонте ${cfg.totalShifts ?? ENDURANCE_FORECAST_LENGTH} смен (проверьте состояние Б1–Б2 и будущую погоду).`;
    }
  } else if (optAction !== null && severity !== "ok") {
    severity = "suboptimal";
    impact = `Отказ от постройки при том, что по Беллману требовался проект «${recoveryNames[optAction] ?? optAction}».`;
  }

  const audit = upsertAudit(session.auditTrail, {
    station: "dp",
    stepLabel: "Шаг 3: Выбор проекта развития",
    playerInput: recoveryNames[key] ?? key,
    expectedLogic: `Оптимальное решение по уравнению Беллмана: ${optAction ? recoveryNames[optAction] : "Отложить строительство"}.`,
    severity,
    impactSummary: impact,
  });

  return {
    ...session,
    dpSetupConfirmed: true,
    dpSession: { ...session.dpSession, rowIndex: session.dpSession.rows.length, complete: true },
    recoveryAction: action,
    dpChoiceConfirmed: true,
    staleStations: { ...session.staleStations, dp: false },
    auditTrail: audit,
    lastFeedback: neutralFeedback(
      "Проект выбран",
      action
        ? `Выбран «${recoveryNames[action]}». Можно разместить на карте или сразу запускать смену.`
        : "Выбрано ожидание без строительства.",
    ),
  };
}

export function collectShiftDecisions(session: GameSession): ShiftDecisions {
  return {
    dieselLoad: getActiveDieselLoad(session) ?? 0,
    batteryDelta: session.batteryConfirmed ? session.batteryDelta : 0,
    switches: { ...session.switches },
    energy: session.allocation ? { ...session.allocation } : { residential: 0, pump: 0, workshop: 0 },
    production: session.productionPlan ? { ...session.productionPlan } : { cable: 0, parts: 0 },
    recoveryAction: session.dpChoiceConfirmed ? session.recoveryAction : null,
  };
}

function buildFinalShiftAudits(
  session: GameSession,
  decisions: ShiftDecisions,
  result: ShiftResult,
): AlgorithmStepAudit[] {
  const cfg = getSessionConfig(session);
  let trail = [...session.auditTrail];
  const interval = getDieselInterval(session.state, cfg);
  const optDiesel = solveBrokenLinesToEnd(interval.minimum, interval.maximum, cfg.diesel);
  const optX = optDiesel.best?.x ?? interval.minimum;

  if (getActiveDieselLoad(session) === null) {
    trail = upsertAudit(trail, {
      station: "diesel",
      stepLabel: "Рабочая нагрузка дизеля x",
      playerInput: "не настроено (0,000)",
      expectedLogic: `Требовался поиск минимума C(x) на [0; ${interval.maximum.toFixed(4)}], x* ≈ ${optX.toFixed(3)}.`,
      severity: "error",
      impactSummary: "Генератор запущен на холостых 0,00 — дефицит выработки в сети.",
    });
  }

  const budget = Math.max(0, result.energyBudget);
  const caps = getEnergyCaps(decisions.switches, cfg, session.state);
  const optLag = solveLagrangeToEnd(budget, cfg.lagrange.weights, [caps.residential, caps.pump, caps.workshop]);

  if (session.state.assets.branchDamaged && decisions.switches.branch) {
    trail = appendAudit(trail, {
      station: "lagrange",
      stepLabel: "Аварийное включение ветки Б1–Б2",
      playerInput: "Рубильник Б1–Б2: ВКЛ при обрыве",
      expectedLogic: "При обрыве ответвление Б1–Б2 должно оставаться отключённым до завершения ремонта.",
      severity: "error",
      impactSummary: "Замыкание оборванной линии под напряжением вызвало электрическую дугу и короткое замыкание!",
    });
  }

  if (!session.allocation) {
    trail = upsertAudit(trail, {
      station: "lagrange",
      stepLabel: "Распределение мощности",
      playerInput: "не задано (0 / 0 / 0)",
      expectedLogic: `При E=${budget.toFixed(3)} и весах [${cfg.lagrange.weights.join(", ")}] оптимум ККТ: e_r=${optLag.allocation.residential.toFixed(2)}, e_p=${optLag.allocation.pump.toFixed(2)}, e_w=${optLag.allocation.workshop.toFixed(2)}.`,
      severity: "error",
      impactSummary: "Энергия не распределена — встали насос, цех и отопление домов.",
    });
  }

  const workshopE = decisions.switches.workshop ? Math.max(0, decisions.energy.workshop) : 0;
  const optProd = solveSimplexToEnd(createProductionSimplexProblem(session.state, workshopE, cfg));
  const optSol = getSimplexSolution(optProd);
  if (!session.productionPlan) {
    trail = upsertAudit(trail, {
      station: "simplex",
      stepLabel: "План выпуска цеха",
      playerInput: "не задано (0 / 0)",
      expectedLogic: `Оптимум симплекса: кабель c*=${(optSol?.originalVariables[0] ?? 0).toFixed(3)}, детали p*=${(optSol?.originalVariables[1] ?? 0).toFixed(3)}.`,
      severity: workshopE > 0.2 ? "suboptimal" : "ok",
      impactSummary: workshopE > 0.2 ? "Цех простоял с энергией без выпуска материалов." : "Выпуск не запланирован.",
    });
  }

  const bestDp = solveGridDpToEnd(session.state, cfg, {
    dieselLoad: decisions.dieselLoad,
    batteryDelta: decisions.batteryDelta,
    switches: decisions.switches,
    energy: decisions.energy,
    production: decisions.production,
  });
  const bestPol = bestDp.policy[0]?.action ?? null;
  if (!session.dpChoiceConfirmed && bestPol !== null) {
    trail = upsertAudit(trail, {
      station: "dp",
      stepLabel: "План развития (Штаб 04)",
      playerInput: "не выбран (ожидание)",
      expectedLogic: `При текущих ресурсах уравнение Беллмана предписывало проект «${recoveryNames[bestPol]}».`,
      severity: "suboptimal",
      impactSummary: "Проект развития не заказан, что ухудшило состояние посёлка к следующей смене.",
    });
  }

  return trail;
}

function computeReferenceShiftOptima(
  state: GridState,
  decisions: ShiftDecisions,
  cfg: MissionConfig,
): ReferenceShiftOptima & { dpChosenValue: number | null } {
  const interval = getDieselInterval(state, cfg);
  const broken = solveBrokenLinesToEnd(interval.minimum, interval.maximum, cfg.diesel);
  const dieselOptimalX = broken.best?.x ?? interval.minimum;
  const dieselOptimalCost = broken.best?.value ?? dieselCost(dieselOptimalX);
  const dieselOptimalEnergy =
    state.assets.dieselDamaged
      ? 0
      : cfg.diesel.baseEnergy + cfg.diesel.energyPerLoad * dieselOptimalX;

  const solar = getSolarEnergy(state, cfg);
  const playerFuelNeeded =
    cfg.diesel.baseFuelCost + cfg.diesel.fuelPerLoad * Math.max(0, decisions.dieselLoad);
  const playerDieselValid =
    !state.assets.dieselDamaged &&
    Number.isFinite(decisions.dieselLoad) &&
    decisions.dieselLoad >= 0 &&
    decisions.dieselLoad <= cfg.diesel.maxLoad + BALANCE_CONFIG.tolerances.dieselMaxOverspeedGrace &&
    playerFuelNeeded <= state.fuel + BALANCE_CONFIG.tolerances.fuelOverburnGrace;
  const playerDieselEnergy = playerDieselValid
    ? cfg.diesel.baseEnergy +
      cfg.diesel.energyPerLoad * Math.min(decisions.dieselLoad, cfg.diesel.maxLoad)
    : dieselOptimalEnergy;

  const bounds = getBatteryDeltaBounds(state, cfg);
  const clampedDeltaB = Math.max(bounds.minDelta, Math.min(bounds.maxDelta, decisions.batteryDelta));
  const refBudget = Math.max(0, playerDieselEnergy + solar - clampedDeltaB);
  const caps = getEnergyCaps(decisions.switches, cfg, state);
  const lagOpt = solveLagrangeToEnd(refBudget, cfg.lagrange.weights, [
    caps.residential,
    caps.pump,
    caps.workshop,
  ]);

  const playerWork =
    decisions.switches.workshop && decisions.energy.workshop > 0 && decisions.energy.workshop <= caps.workshop + 0.1
      ? decisions.energy.workshop
      : lagOpt.allocation.workshop;
  const simSolved = solveSimplexToEnd(createProductionSimplexProblem(state, Math.max(0, playerWork), cfg));
  const simSol = getSimplexSolution(simSolved);
  const simplexOptimalPlan: ProductionPlan = {
    cable: simSol?.originalVariables[0] ?? 0,
    parts: simSol?.originalVariables[1] ?? 0,
  };
  const simplexOptimalValue = simSol?.objectiveValue ?? 0;

  const clippedProd: ProductionPlan = {
    cable: Math.max(0, Math.min(getCableMaxLimit(state, cfg), decisions.production.cable)),
    parts: Math.max(0, decisions.production.parts),
  };
  const customOpsDp = solveGridDpToEnd(state, cfg, {
    dieselLoad: Math.max(0, Math.min(cfg.diesel.maxLoad, decisions.dieselLoad)),
    batteryDelta: clampedDeltaB,
    switches: decisions.switches,
    energy: {
      residential: Math.max(0, Math.min(caps.residential, decisions.energy.residential)),
      pump: Math.max(0, Math.min(caps.pump, decisions.energy.pump)),
      workshop: Math.max(0, Math.min(caps.workshop, decisions.energy.workshop)),
    },
    production: clippedProd,
  });
  const baseDp = cfg.endurance && customOpsDp.feasible ? customOpsDp : solveGridDpToEnd(state, cfg);
  const chosenFromCustom = customOpsDp.initialNode.candidates.find((c) => c.action === decisions.recoveryAction);
  const chosenFromBase = baseDp.initialNode.candidates.find((c) => c.action === decisions.recoveryAction);
  const chosenCandValue =
    chosenFromCustom?.value ??
    (decisions.recoveryAction === baseDp.policy[0]?.action ? chosenFromBase?.value ?? baseDp.initialNode.value : chosenFromBase?.value ?? null);

  return {
    dieselOptimalX,
    dieselOptimalCost,
    dieselOptimalEnergy,
    lagrangeOptimalUtility: lagOpt.utility,
    lagrangeOptimalAllocation: lagOpt.allocation,
    simplexOptimalValue,
    simplexOptimalPlan,
    dpOptimalValue: baseDp.initialNode.value,
    dpOptimalAction: baseDp.policy[0]?.action ?? null,
    dpChosenValue: chosenCandValue,
  };
}

export function prepareShiftSimulation(session: GameSession): PreparedShiftSimulation {
  const cfg = getSessionConfig(session);
  const decisions = collectShiftDecisions(session);
  const referenceOptima = computeReferenceShiftOptima(session.state, decisions, cfg);
  const result = simulateShiftExecution(
    session.state,
    decisions,
    cfg,
    referenceOptima,
    BALANCE_CONFIG,
  );
  const auditTrail = buildFinalShiftAudits(session, decisions, result);
  return { decisions, result, auditTrail };
}

function buildShiftDiffs(prev: GridState, next: GridState, result: ShiftResult): string[] {
  const diffs: string[] = [
    `Топливо: ${prev.fuel.toFixed(2)} → ${next.fuel.toFixed(2)}`,
    `Вода: ${prev.water.toFixed(2)} → ${next.water.toFixed(2)} (насос +${result.waterAdded.toFixed(2)}, расход −${result.waterConsumed.toFixed(2)})`,
    `Батарея: ${prev.batteryCharge.toFixed(2)} → ${next.batteryCharge.toFixed(2)} / ${next.batteryCapacity.toFixed(2)}`,
    `Склад: М ${next.metal.toFixed(2)}, К ${next.components.toFixed(2)}, Каб ${next.cable.toFixed(2)}, Дет ${next.parts.toFixed(2)}`,
    `Комфорт: ${prev.comfort} → ${next.comfort} / 5`,
  ];
  for (const acc of result.accidents) diffs.push(`АВАРИЯ: ${acc}`);
  for (const cas of result.casualtiesInShift) diffs.push(`ПОТЕРЯ: ${cas.name} — ${cas.cause}`);
  if (prev.assets.branchDamaged && !next.assets.branchDamaged) {
    diffs.push("Ответвление Б1–Б2 отремонтировано.");
  }
  const ledger = result.resourceLedger;
  if (ledger && (ledger.fuel.added || ledger.metal.added || ledger.components.added)) {
    diffs.push(`Поставка к смене ${result.shiftNumber + 1} · топливо +${ledger.fuel.added.toFixed(2)}, металл +${ledger.metal.added.toFixed(2)}, компоненты +${ledger.components.added.toFixed(2)}.`);
  }
  return diffs;
}

export function commitShiftSimulation(
  session: GameSession,
  prepared: PreparedShiftSimulation,
): GameSession {
  const { result, auditTrail } = prepared;
  const nextState = applyShift(session.state, result);
  const diffs = buildShiftDiffs(session.state, nextState, result);
  const cfg = getSessionConfig(session);
  const history = [
    ...(cfg.endurance ? session.history.slice(-5) : session.history),
    { shiftNumber: result.shiftNumber, result, diffs, auditTrail },
  ];
  const reportTotals = { ...session.reportTotals, stationSums: { ...session.reportTotals.stationSums } };
  if (result.evaluation) {
    reportTotals.evaluatedShifts += 1;
    reportTotals.efficiencySum += result.evaluation.overallEfficiency;
    for (const score of result.evaluation.stations) reportTotals.stationSums[score.station] += score.efficiency;
  }
  const status = getMissionStatus(nextState, cfg);

  if (status.kind === "ongoing") {
    return createGameSession({
      state: nextState,
      history,
      shiftDiffs: diffs,
      learning: session.learning,
      previousWaveId: session.waveState.sessionWave.id,
      profileId: session.profileId,
      seed: cfg.endurance?.seed,
      reportTotals,
    });
  }

  return {
    ...session,
    state: nextState,
    switches: { ...nextState.assets.switches },
    auditTrail,
    history,
    reportTotals,
    shiftDiffs: diffs,
    lastFeedback: neutralFeedback(
      status.kind === "won" ? "Смена завершена: победа" : "Смена завершена: авария",
      "Подробный разбор причин и алгоритмов представлен в отчёте.",
    ),
  };
}
