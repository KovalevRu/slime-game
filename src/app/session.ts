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
  stepDynamicProgramming,
  stepLagrange,
  stepSimplex,
  submitBrokenLinesSample,
  type BrokenLinesSession,
  type DpLearningSession,
  type DpResult,
  type LagrangeSession,
  type SimplexSession,
} from "../algorithms/index.ts";
import { MISSION_CONFIG, createInitialGridState } from "../domain/mission.ts";
import {
  getBatteryDeltaBounds,
  getDieselInterval,
  getEnergyCaps,
  getMissionStatus,
  getSolarEnergy,
} from "../domain/model.ts";
import type {
  EnergyAllocation,
  GridState,
  LineSwitchId,
  LineSwitchSet,
  ProductionPlan,
  RecoveryAction,
  ShiftDecisions,
  ShiftResult,
} from "../domain/types.ts";
import {
  createLearningComponent,
  dispatchLearningAction,
  evaluateFormulaInput,
  type LearningComponentOptions,
  type LearningComponentState,
  type LearningFeedback,
  type LearningStepEvaluation,
} from "../learning/index.ts";
import { previewShift, applyShift } from "../transitions/shift.ts";

export type StationId = "diesel" | "lagrange" | "simplex" | "dp";

export interface ShiftHistoryEntry {
  shiftNumber: number;
  result: ShiftResult;
  diffs: string[];
}

export interface GameSession {
  state: GridState;
  activeStation: StationId;
  switches: LineSwitchSet;
  batteryDelta: number;

  dieselSetupConfirmed: boolean;
  dieselSession: BrokenLinesSession;
  dieselSuboptimalLoad: number | null;
  draftDieselX: string;

  lagrangeSession: LagrangeSession;
  draftLambda: number;
  allocation: EnergyAllocation | null;

  simplexSetupConfirmed: boolean;
  simplexSession: SimplexSession;
  draftSimplexRow: string;
  draftSimplexCol: string;
  draftSimplexPivot: string;
  productionPlan: ProductionPlan | null;

  dpSetupConfirmed: boolean;
  dpResult: DpResult<GridState, RecoveryAction>;
  dpSession: DpLearningSession<GridState>;
  recoveryAction: RecoveryAction;

  shiftPreview: ShiftResult | null;
  history: ShiftHistoryEntry[];
  learning: Record<StationId, LearningComponentState<StationId, null>>;
  lastFeedback: LearningFeedback;
  hintVisible: boolean;
  shiftDiffs: string[];
}

const stationHints: Record<StationId, readonly string[]> = {
  diesel: [
    "Правая граница нагрузки дизеля ограничена запасом топлива: 0,2 + 0,8x ≤ F, то есть x ≤ min(1, (F − 0,2)/0,8).",
    "Для метода ломаных используйте L ≥ 1,2 и точность ε = 0,05. Точку x с наименьшей нижней оценкой можно выбрать на графике, а C(x) ввести числом или формулой.",
  ],
  lagrange: [
    "Функция Лагранжа для максимизации: L = U − λ(h + w + m − E). Отключённые линии имеют предел 0 и исключаются.",
    "Из условий wᵢ/(1+eᵢ) = λ для активных линий найдите λ так, чтобы сумма долей равнялась бюджету E (с учётом пределов 5/4/3).",
  ],
  simplex: [
    "В задаче максимизации разрешающий столбец — с наиболее отрицательным коэффициентом в индексной строке Z.",
    "Для выбора строки разделите правую часть b на положительные элементы выбранного столбца (ratio test) и возьмите минимальное отношение.",
  ],
  dp: [
    "В таблице Беллмана Vₜ(S) = maxₐ [ r(S, a) + Vₜ₊₁(S') ]. Недопустимые терминальные состояния имеют значение −∞ (оставьте поле пустым).",
    "Проверьте, достаточно ли выпущено кабеля (1,0) и запчастей (0,5) для ремонта ответвления после первой смены.",
  ],
};

function makeLearnerOptions(
  station: StationId,
  evaluation?: LearningStepEvaluation<StationId, null>,
): LearningComponentOptions<StationId, null> {
  return {
    initialStep: station,
    initialData: null,
    hints: stationHints,
    evaluate: () =>
      evaluation ?? { accepted: false, message: "Текущий шаг проверяется модулем метода." },
    confirm: () =>
      evaluation ?? { accepted: false, message: "Текущий шаг проверяется модулем метода." },
    resetData: () => null,
  };
}

function withLearningEvent(
  session: GameSession,
  station: StationId,
  action: Parameters<typeof dispatchLearningAction<StationId, null>>[1],
  evaluation?: LearningStepEvaluation<StationId, null>,
): { learning: GameSession["learning"]; feedback: LearningFeedback } {
  const dispatched = dispatchLearningAction(
    session.learning[station],
    action,
    makeLearnerOptions(station, evaluation),
  );
  return {
    learning: { ...session.learning, [station]: dispatched.state },
    feedback: dispatched.feedback,
  };
}

export function getActiveDieselLoad(session: GameSession): number | null {
  if (session.dieselSuboptimalLoad !== null) return session.dieselSuboptimalLoad;
  if (session.dieselSession.status === "converged" && session.dieselSession.best) {
    return session.dieselSession.best.x;
  }
  return null;
}

export function getEffectiveEnergyBudget(session: GameSession): number {
  const load = getActiveDieselLoad(session);
  const interval = getDieselInterval(session.state);
  const referenceSearch =
    load === null && interval.feasible
      ? solveBrokenLinesToEnd(interval.minimum, interval.maximum, MISSION_CONFIG.diesel)
      : null;
  const effectiveLoad = load ?? referenceSearch?.best?.x ?? interval.minimum;
  const dieselEnergy = MISSION_CONFIG.diesel.baseEnergy + MISSION_CONFIG.diesel.energyPerLoad * effectiveLoad;
  const solarEnergy = getSolarEnergy(session.state);
  return Math.max(0, dieselEnergy + solarEnergy - session.batteryDelta);
}

function getWorkshopEnergyForSimplex(session: GameSession): number {
  if (!session.switches.workshop) return 0;
  if (session.allocation) return session.allocation.workshop;
  const caps = getEnergyCaps(session.switches);
  const budget = getEffectiveEnergyBudget(session);
  return solveLagrangeToEnd(budget, MISSION_CONFIG.lagrange.weights, [
    caps.residential,
    caps.pump,
    caps.workshop,
  ]).allocation.workshop;
}

function rebuildDownstreamFromLagrange(session: GameSession): GameSession {
  const budget = getEffectiveEnergyBudget(session);
  const caps = getEnergyCaps(session.switches);
  const lagrangeSession = createLagrangeSession(budget, [
    caps.residential,
    caps.pump,
    caps.workshop,
  ]);
  const previewLag = solveLagrangeToEnd(budget, MISSION_CONFIG.lagrange.weights, [
    caps.residential,
    caps.pump,
    caps.workshop,
  ]);
  const previewAlloc = previewLag.allocation;
  const workshopEnergy = session.switches.workshop ? previewAlloc.workshop : 0;
  const simplexSession = createSimplexSession(
    createProductionSimplexProblem(session.state, workshopEnergy),
  );
  return {
    ...session,
    lagrangeSession,
    draftLambda: Number(Math.max(0.4, Math.min(3.0, previewLag.lambda * 1.15)).toFixed(2)),
    allocation: null,
    simplexSetupConfirmed: false,
    simplexSession,
    draftSimplexRow: "",
    draftSimplexCol: "",
    draftSimplexPivot: "",
    productionPlan: null,
    shiftPreview: null,
    learning: {
      ...session.learning,
      lagrange: createLearningComponent(makeLearnerOptions("lagrange")),
      simplex: createLearningComponent(makeLearnerOptions("simplex")),
    },
  };
}

function rebuildDpIfReady(session: GameSession): GameSession {
  const dieselLoad = getActiveDieselLoad(session);
  let customOps: Omit<ShiftDecisions, "recoveryAction"> | undefined;
  if (dieselLoad !== null && session.allocation && session.productionPlan) {
    customOps = {
      dieselLoad,
      batteryDelta: session.batteryDelta,
      switches: { ...session.switches },
      energy: { ...session.allocation },
      production: { ...session.productionPlan },
    };
  }
  const dpResult = solveGridDpToEnd(session.state, MISSION_CONFIG, customOps);
  const dpSession = createGridDpLearningSession(dpResult);
  const validCurrent =
    session.recoveryAction === null ||
    dpResult.initialNode.candidates.some((c) => c.action === session.recoveryAction);
  return {
    ...session,
    dpResult,
    dpSession,
    recoveryAction: validCurrent ? session.recoveryAction : dpResult.policy[0]?.action ?? null,
    shiftPreview: null,
  };
}

export function createGameSession(
  state: GridState = createInitialGridState(),
  history: ShiftHistoryEntry[] = [],
  shiftDiffs: string[] = [],
  preservedLearning?: Record<StationId, LearningComponentState<StationId, null>>,
): GameSession {
  const interval = getDieselInterval(state);
  const seededDiesel = interval.feasible
    ? solveBrokenLinesToEnd(interval.minimum, interval.maximum, MISSION_CONFIG.diesel)
    : null;
  const seededLoad = seededDiesel?.best?.x ?? interval.minimum;
  const dieselEnergy = MISSION_CONFIG.diesel.baseEnergy + MISSION_CONFIG.diesel.energyPerLoad * seededLoad;
  const solarEnergy = getSolarEnergy(state);
  const budget = dieselEnergy + solarEnergy;

  const switches: LineSwitchSet = { ...state.assets.switches };
  const caps = getEnergyCaps(switches);
  const seededLagrange = solveLagrangeToEnd(budget, MISSION_CONFIG.lagrange.weights, [
    caps.residential,
    caps.pump,
    caps.workshop,
  ]);
  const workshopEnergy = switches.workshop ? seededLagrange.allocation.workshop : 0;
  const dpResult = solveGridDpToEnd(state);

  const learning = preservedLearning
    ? preservedLearning
    : ({
        diesel: createLearningComponent(makeLearnerOptions("diesel")),
        lagrange: createLearningComponent(makeLearnerOptions("lagrange")),
        simplex: createLearningComponent(makeLearnerOptions("simplex")),
        dp: createLearningComponent(makeLearnerOptions("dp")),
      } satisfies Record<StationId, LearningComponentState<StationId, null>>);

  const dieselSession = createBrokenLinesSession(interval.minimum, interval.maximum, MISSION_CONFIG.diesel);

  return {
    state,
    activeStation: "diesel",
    switches,
    batteryDelta: 0,
    dieselSetupConfirmed: false,
    dieselSession,
    dieselSuboptimalLoad: null,
    draftDieselX: dieselSession.nextPoint !== null ? dieselSession.nextPoint.toFixed(4) : "",
    lagrangeSession: createLagrangeSession(budget, [caps.residential, caps.pump, caps.workshop]),
    draftLambda: Number(Math.max(0.4, Math.min(3.5, seededLagrange.lambda * 1.18)).toFixed(2)),
    allocation: null,
    simplexSetupConfirmed: false,
    simplexSession: createSimplexSession(createProductionSimplexProblem(state, workshopEnergy)),
    draftSimplexRow: "",
    draftSimplexCol: "",
    draftSimplexPivot: "",
    productionPlan: null,
    dpSetupConfirmed: false,
    dpResult,
    dpSession: createGridDpLearningSession(dpResult),
    recoveryAction: dpResult.policy[0]?.action ?? null,
    shiftPreview: null,
    history,
    learning,
    lastFeedback: {
      kind: "accepted",
      title: `Смена ${state.completedShifts + 1} из ${MISSION_CONFIG.totalShifts}`,
      message:
        state.completedShifts === 0
          ? "Осмотрите схему посёлка, выберите режим генератора, включите доступные линии и пройдите четыре метода."
          : "Смена 2 началась с новым состоянием сети. Проверьте изменения после первой смены и включите отремонтированные линии.",
      revealsAnswer: false,
    },
    hintVisible: false,
    shiftDiffs,
  };
}

export function setActiveStation(session: GameSession, station: StationId): GameSession {
  return { ...session, activeStation: station, hintVisible: false };
}

export function toggleLineSwitch(session: GameSession, id: LineSwitchId): GameSession {
  if (id === "branch" && session.state.assets.branchDamaged) {
    return {
      ...session,
      lastFeedback: {
        kind: "incorrect-step",
        title: "Ответвление повреждено",
        message: "Выключатель двух жилых блоков нельзя замкнуть до ремонта линии.",
        rule: "Повреждённый участок сначала ремонтируется по итогам смены в плане восстановления (DP).",
        checkedCondition: "branchDamaged === false",
        consequence: "Ответвление остаётся обесточенным в текущей смене.",
        revealsAnswer: false,
      },
    };
  }
  const nextSwitches: LineSwitchSet = { ...session.switches, [id]: !session.switches[id] };
  const labelMap: Record<LineSwitchId, string> = {
    residential: "Жилой сектор",
    branch: "Ответвление к двум жилым блокам",
    pump: "Водяная станция",
    workshop: "Мастерская",
  };

  let updated: GameSession = {
    ...session,
    switches: nextSwitches,
    shiftPreview: null,
    lastFeedback: {
      kind: "accepted",
      title: `Линия: ${labelMap[id]}`,
      message: nextSwitches[id]
        ? "Выключатель замкнут. Потребитель участвует в распределении энергии."
        : "Выключатель разомкнут. Линия обесточена, её предел мощности равен 0.",
      revealsAnswer: false,
    },
  };

  if (id !== "branch") {
    updated = rebuildDownstreamFromLagrange(updated);
  }
  return rebuildDpIfReady(updated);
}

export function setBatteryDelta(session: GameSession, rawDelta: number): GameSession {
  const bounds = getBatteryDeltaBounds(session.state);
  if (!Number.isFinite(rawDelta)) return session;
  const clamped = Math.max(bounds.minDelta, Math.min(bounds.maxDelta, Math.round(rawDelta * 100) / 100));
  const updated = rebuildDownstreamFromLagrange({
    ...session,
    batteryDelta: clamped,
    lastFeedback: {
      kind: "accepted",
      title: "Режим аккумулятора обновлён",
      message:
        clamped === 0
          ? "Батарея переведена в резерв (ΔB = 0)."
          : clamped > 0
            ? `Батарея заряжается на +${clamped.toFixed(2)} (бюджет сети уменьшен на ${clamped.toFixed(2)}).`
            : `Батарея разряжается на ${clamped.toFixed(2)} (в бюджет сети добавлено ${(-clamped).toFixed(2)}).`,
      revealsAnswer: false,
    },
  });
  return rebuildDpIfReady(updated);
}

export function toggleModelParameter(session: GameSession, station: StationId, param: string): GameSession {
  const { learning, feedback } = withLearningEvent(session, station, {
    type: "toggle-parameter",
    parameter: param,
  });
  return { ...session, learning, lastFeedback: feedback, hintVisible: false };
}

export function addExtraParameter(session: GameSession, station: StationId, param: string, value: string): GameSession {
  const { learning, feedback } = withLearningEvent(session, station, {
    type: "add-extra-parameter",
    parameter: param,
    value,
  });
  return { ...session, learning, lastFeedback: feedback, hintVisible: false };
}

export function requestStationHint(session: GameSession): GameSession {
  const { learning, feedback } = withLearningEvent(session, session.activeStation, {
    type: "request-hint",
  });
  return { ...session, learning, lastFeedback: feedback, hintVisible: true };
}

export function resetCurrentStation(session: GameSession): GameSession {
  const station = session.activeStation;
  const { learning, feedback } = withLearningEvent(session, station, { type: "reset-station" });
  const base: GameSession = { ...session, learning, hintVisible: false, lastFeedback: feedback, shiftPreview: null };

  if (station === "diesel") {
    const interval = getDieselInterval(session.state);
    const dieselSession = createBrokenLinesSession(interval.minimum, interval.maximum, MISSION_CONFIG.diesel);
    return rebuildDpIfReady(
      rebuildDownstreamFromLagrange({
        ...base,
        dieselSetupConfirmed: false,
        dieselSession,
        dieselSuboptimalLoad: null,
        draftDieselX: dieselSession.nextPoint !== null ? dieselSession.nextPoint.toFixed(4) : "",
      }),
    );
  }
  if (station === "lagrange") {
    return rebuildDpIfReady(rebuildDownstreamFromLagrange(base));
  }
  if (station === "simplex") {
    const workshopEnergy = getWorkshopEnergyForSimplex(base);
    return rebuildDpIfReady({
      ...base,
      simplexSetupConfirmed: false,
      simplexSession: createSimplexSession(createProductionSimplexProblem(session.state, workshopEnergy)),
      draftSimplexRow: "",
      draftSimplexCol: "",
      draftSimplexPivot: "",
      productionPlan: null,
    });
  }
  const dpResult = solveGridDpToEnd(session.state);
  return {
    ...base,
    dpSetupConfirmed: false,
    dpResult,
    dpSession: createGridDpLearningSession(dpResult),
    recoveryAction: dpResult.policy[0]?.action ?? null,
  };
}

export function submitDieselParameters(
  session: GameSession,
  rawLower: string,
  rawUpper: string,
  rawL: string,
  rawEps: string,
): GameSession {
  const pLower = evaluateFormulaInput(rawLower);
  const pUpper = evaluateFormulaInput(rawUpper);
  const pL = evaluateFormulaInput(rawL);
  const pEps = evaluateFormulaInput(rawEps);

  if (!pLower.ok || !pUpper.ok || !pL.ok || !pEps.ok) {
    const { learning, feedback } = withLearningEvent(session, "diesel", {
      type: "submit-value",
      step: "diesel",
      rawValue: !pLower.ok ? rawLower : !pUpper.ok ? rawUpper : !pL.ok ? rawL : rawEps,
    });
    return { ...session, learning, lastFeedback: feedback };
  }

  const interval = getDieselInterval(session.state);
  const lowerOk = Math.abs(pLower.value - interval.minimum) <= 0.005;
  const upperOk = Math.abs(pUpper.value - interval.maximum) <= 0.005;
  const minL = MISSION_CONFIG.diesel.minLipschitzBound;
  const lipschitzOk = pL.value + 1e-6 >= minL && pL.value <= 10;
  const epsOk = pEps.value > 0 && pEps.value <= 0.25;

  if (!lowerOk || !upperOk || !lipschitzOk || !epsOk) {
    const message = !lowerOk || !upperOk
      ? `Границы [${pLower.value.toFixed(3)}; ${pUpper.value.toFixed(3)}] не соответствуют запасу топлива (${session.state.fuel.toFixed(2)}) и пределам дизеля.`
      : !lipschitzOk
        ? `Оценка Липшица L=${pL.value.toFixed(2)} слишком мала или велика (требуется L ≥ ${minL}).`
        : "Точность ε должна быть положительной (рекомендуется 0,05).";

    const { learning, feedback } = withLearningEvent(
      session,
      "diesel",
      { type: "confirm-step", step: "diesel" },
      {
        accepted: false,
        message,
        rule: "Допустимый интервал x ∈ [0; min(1, (F − 0,2)/0,8)], L ≥ 1,2, ε > 0.",
        inputSummary: `x ∈ [${pLower.value.toFixed(3)}; ${pUpper.value.toFixed(3)}], L=${pL.value}, ε=${pEps.value}`,
        checkedCondition: "Соответствие границ остатку топлива и условиям Липшица",
        consequence: "Поиск режима дизеля не запущен; топливо не списано.",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  const model = {
    ...MISSION_CONFIG.diesel,
    lipschitzBound: pL.value,
    searchTolerance: pEps.value,
  };
  const dieselSession = createBrokenLinesSession(interval.minimum, interval.maximum, model);
  const { learning, feedback } = withLearningEvent(
    session,
    "diesel",
    { type: "confirm-step", step: "diesel" },
    {
      accepted: true,
      message: "Параметры метода ломаных приняты. Перейдите к пошаговому выбору точек на графике.",
    },
  );

  return {
    ...session,
    dieselSetupConfirmed: true,
    dieselSession,
    dieselSuboptimalLoad: null,
    draftDieselX: dieselSession.nextPoint !== null ? dieselSession.nextPoint.toFixed(4) : "",
    learning,
    lastFeedback: feedback,
  };
}

export function selectDieselPointDraft(session: GameSession, xValue: number): GameSession {
  return { ...session, draftDieselX: xValue.toFixed(4) };
}

export function probeDieselThrottle(session: GameSession, xValue: number): GameSession {
  const expectedVal = dieselCost(xValue);
  return submitDieselSample(session, String(xValue), String(expectedVal));
}

export function setDraftLambda(session: GameSession, lambdaValue: number): GameSession {
  if (!Number.isFinite(lambdaValue)) return session;
  const clamped = Math.max(0.25, Math.min(4.5, Math.round(lambdaValue * 1000) / 1000));
  return { ...session, draftLambda: clamped };
}

export function applyLagrangeWheel(session: GameSession): GameSession {
  const budget = getEffectiveEnergyBudget(session);
  const caps = getEnergyCaps(session.switches);
  const capArr = [caps.residential, caps.pump, caps.workshop] as const;
  const weights = MISSION_CONFIG.lagrange.weights;
  const lam = session.draftLambda;

  const res = Math.min(capArr[0], Math.max(0, weights[0] / lam - 1));
  const pump = Math.min(capArr[1], Math.max(0, weights[1] / lam - 1));
  const work = Math.min(capArr[2], Math.max(0, weights[2] / lam - 1));
  const sum = res + pump + work;

  if (sum > budget + 0.005) {
    const { learning, feedback } = withLearningEvent(
      session,
      "lagrange",
      { type: "confirm-step", step: "lagrange" },
      {
        accepted: false,
        message: `Перегрузка сети! При давлении λ=${lam.toFixed(2)} нагрузка требует ${sum.toFixed(2)}, а доступный бюджет равен ${budget.toFixed(2)}. Повысьте λ.`,
        rule: "Суммарное потребление Σeᵢ не может превышать доступный бюджет E.",
        inputSummary: `λ=${lam.toFixed(2)} → Σe=${sum.toFixed(2)} > ${budget.toFixed(2)}`,
        checkedCondition: "e_r + e_p + e_w ≤ E_budget",
        consequence: "План не применён — поднимите λ или выключите второстепенную линию.",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  let lag =
    session.lagrangeSession.phase === "complete"
      ? createLagrangeSession(budget, [caps.residential, caps.pump, caps.workshop])
      : session.lagrangeSession;

  if (lag.phase === "lagrangian") {
    lag = stepLagrange(lag, {
      step: "lagrangian",
      multiplierSign: "minus",
      constraint: "sum-minus-energy",
    }).session;
  }
  if (lag.phase === "derivatives") {
    lag = stepLagrange(lag, {
      step: "derivatives",
      numerators: [
        caps.residential > 0 ? 5 : 0,
        caps.pump > 0 ? 4 : 0,
        caps.workshop > 0 ? 3 : 0,
      ],
      denominatorOffset: 1,
      denominatorPower: 1,
      multiplierCoefficient: 1,
    }).session;
  }
  if (lag.phase === "lambda") {
    const opt = solveLagrangeToEnd(budget, weights, [caps.residential, caps.pump, caps.workshop]);
    lag = stepLagrange(lag, { step: "lambda", value: opt.lambda }).session;
  }

  const alloc: EnergyAllocation = { residential: res, pump, workshop: work };
  const allocRes = stepLagrange(lag, { step: "allocation", value: alloc });
  const suboptimal = allocRes.accepted && allocRes.session.completion === "feasible-suboptimal";
  const { learning, feedback } = withLearningEvent(
    session,
    "lagrange",
    { type: "confirm-step", step: "lagrange" },
    {
      accepted: allocRes.accepted,
      feasibleSuboptimal: suboptimal,
      message: allocRes.message,
    },
  );
  if (!allocRes.accepted) return { ...session, learning, lastFeedback: feedback };

  const workshopEnergy = session.switches.workshop ? alloc.workshop : 0;
  const updated: GameSession = {
    ...session,
    lagrangeSession: allocRes.session,
    allocation: alloc,
    simplexSetupConfirmed: false,
    simplexSession: createSimplexSession(createProductionSimplexProblem(session.state, workshopEnergy)),
    productionPlan: null,
    draftSimplexRow: "",
    draftSimplexCol: "",
    draftSimplexPivot: "",
    learning,
    lastFeedback: feedback,
  };
  return rebuildDpIfReady(updated);
}

export function applyDpCardChoice(
  session: GameSession,
  value: number | null,
  actionKey: string | null,
): GameSession {
  const fd = new FormData();
  fd.set("value", value === null ? "" : String(value));
  fd.set("action", actionKey ?? "");
  return submitDpRow(session, fd);
}

/** Game-mode helper: probes engine RPM and updates Broken Lines envelope + live diesel load. */
export function tuneDieselEngine(session: GameSession, xValue: number): GameSession {
  const interval = getDieselInterval(session.state);
  if (!interval.feasible) return session;
  const clamped = Math.max(interval.minimum, Math.min(interval.maximum, Math.round(xValue * 1000) / 1000));
  let base = session;
  if (!base.dieselSetupConfirmed) {
    base = {
      ...base,
      dieselSetupConfirmed: true,
      dieselSession: createBrokenLinesSession(interval.minimum, interval.maximum, MISSION_CONFIG.diesel),
    };
  }
  const alreadyProbed = base.dieselSession.samples.some((s) => Math.abs(s.x - clamped) <= 1e-4);
  if (!alreadyProbed && clamped > interval.minimum + 1e-4 && clamped < interval.maximum - 1e-4 && base.dieselSession.status === "running") {
    const res = submitBrokenLinesSample(base.dieselSession, clamped, dieselCost(clamped), MISSION_CONFIG.diesel, 0.005);
    if (res.accepted) {
      base = { ...base, dieselSession: res.session };
    }
  }
  const converged = base.dieselSession.status === "converged";
  const finalLoad = converged && base.dieselSession.best ? base.dieselSession.best.x : clamped;
  const isNoisy = dieselCost(clamped) > 0.31;
  const updated = rebuildDownstreamFromLagrange({
    ...base,
    dieselSuboptimalLoad: converged ? null : clamped,
    draftDieselX: clamped.toFixed(4),
    lastFeedback: {
      kind: isNoisy ? "feasible-suboptimal" : "accepted",
      title: converged ? "Найден тихий режим турбины" : isNoisy ? "Вибрация и перерасход топлива" : "Замер турбины снят",
      message: converged
        ? `Минимальный износ на x=${finalLoad.toFixed(3)} — турбина работает ровно.`
        : `Обороты x=${clamped.toFixed(3)}: мощность +${(2 + 8 * clamped).toFixed(2)}, расход ${(0.2 + 0.8 * clamped).toFixed(2)}.`,
      revealsAnswer: false,
    },
  });
  return rebuildDpIfReady(updated);
}

/** Game-mode helper: locks in substation power distribution from the λ valve or manual bypass. */
export function setLagrangeAllocationDirect(
  session: GameSession,
  allocation: EnergyAllocation,
): GameSession {
  const budget = getEffectiveEnergyBudget(session);
  const caps = getEnergyCaps(session.switches);
  const sum = allocation.residential + allocation.pump + allocation.workshop;
  if (sum > budget + 0.01) {
    const { learning, feedback } = withLearningEvent(
      session,
      "lagrange",
      { type: "confirm-step", step: "lagrange" },
      {
        accepted: false,
        message: `Перегрузка подстанции! Запрос ${sum.toFixed(2)} превышает мощность ${budget.toFixed(2)}.`,
        consequence: "Автомат защиты выбил предохранитель.",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }
  if (
    allocation.residential > caps.residential + 0.01 ||
    allocation.pump > caps.pump + 0.01 ||
    allocation.workshop > caps.workshop + 0.01
  ) {
    const { learning, feedback } = withLearningEvent(
      session,
      "lagrange",
      { type: "confirm-step", step: "lagrange" },
      {
        accepted: false,
        message: "Нельзя подать ток на отключённую или перегруженную линию.",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  let lag =
    session.lagrangeSession.phase === "complete"
      ? createLagrangeSession(budget, [caps.residential, caps.pump, caps.workshop])
      : session.lagrangeSession;
  if (lag.phase === "lagrangian") {
    lag = stepLagrange(lag, { step: "lagrangian", multiplierSign: "minus", constraint: "sum-minus-energy" }).session;
  }
  if (lag.phase === "derivatives") {
    lag = stepLagrange(lag, {
      step: "derivatives",
      numerators: [caps.residential > 0 ? 5 : 0, caps.pump > 0 ? 4 : 0, caps.workshop > 0 ? 3 : 0],
      denominatorOffset: 1,
      denominatorPower: 1,
      multiplierCoefficient: 1,
    }).session;
  }
  if (lag.phase === "lambda") {
    const opt = solveLagrangeToEnd(budget, MISSION_CONFIG.lagrange.weights, [caps.residential, caps.pump, caps.workshop]);
    lag = stepLagrange(lag, { step: "lambda", value: opt.lambda }).session;
  }
  const finalRes = stepLagrange(lag, { step: "allocation", value: allocation });
  const suboptimal = finalRes.accepted && finalRes.session.completion === "feasible-suboptimal";
  const workshopEnergy = session.switches.workshop ? allocation.workshop : 0;
  const updated: GameSession = {
    ...session,
    lagrangeSession: finalRes.session,
    allocation,
    simplexSetupConfirmed: true,
    simplexSession: createSimplexSession(createProductionSimplexProblem(session.state, workshopEnergy)),
    productionPlan: null,
    lastFeedback: {
      kind: suboptimal ? "feasible-suboptimal" : "accepted",
      title: suboptimal ? "Питание подано с перекосом" : "Сеть сбалансирована",
      message: `Дома: ${allocation.residential.toFixed(2)}, Насос: ${allocation.pump.toFixed(2)}, Цех: ${allocation.workshop.toFixed(2)}.`,
      revealsAnswer: false,
    },
  };
  return rebuildDpIfReady(updated);
}

/** Game-mode helper: steps or completes Simplex corner routing in the workshop. */
export function stepWorkshopBottleneck(session: GameSession): GameSession {
  const workshopEnergy = getWorkshopEnergyForSimplex(session);
  let sim = session.simplexSetupConfirmed
    ? session.simplexSession
    : createSimplexSession(createProductionSimplexProblem(session.state, workshopEnergy));

  if (sim.status === "ready") {
    const next = getNextPivot(sim);
    if (next.kind === "pivot") {
      sim = stepSimplex(sim, next.enteringColumn, next.leavingRow).session;
    } else {
      sim = solveSimplexToEnd(sim);
    }
  }
  const sol = getSimplexSolution(sim);
  return {
    ...session,
    simplexSetupConfirmed: true,
    simplexSession: sim,
    lastFeedback: {
      kind: "accepted",
      title: sim.status === "optimal" ? "Найден оптимальный раскрой цеха" : "Упор смещён на следующий ресурс",
      message: sol
        ? `Станки готовы выпустить кабель ${sol.originalVariables[0]?.toFixed(2)} и запчасти ${sol.originalVariables[1]?.toFixed(2)}.`
        : "Переключите следующий упор производства или запустите партию.",
      revealsAnswer: false,
    },
  };
}

/** Game-mode helper: launches workshop production batch (optimal or custom). */
export function startWorkshopCraft(session: GameSession, plan: ProductionPlan): GameSession {
  const workshopEnergy = getWorkshopEnergyForSimplex(session);
  const solved = solveSimplexToEnd(createProductionSimplexProblem(session.state, workshopEnergy));
  const readySession: GameSession = {
    ...session,
    simplexSetupConfirmed: true,
    simplexSession: solved,
  };
  let cable = plan.cable;
  let parts = plan.parts;
  if (cable + parts > workshopEnergy && cable + parts <= workshopEnergy + 1e-3) {
    parts = Math.max(0, workshopEnergy - cable);
  }
  const fd = new FormData();
  fd.set("cable", String(cable));
  fd.set("parts", String(parts));
  return submitProductionPlan(readySession, fd);
}

/** Game-mode helper: selects the night repair/upgrade order directly from forecast cards. */
export function chooseNightWorkOrder(session: GameSession, action: RecoveryAction): GameSession {
  if (action !== null) {
    if (action === "repair" && !session.state.assets.branchDamaged) {
      return {
        ...session,
        lastFeedback: {
          kind: "incorrect-step",
          title: "Ответвление уже восстановлено",
          message: "Линия к домам Б1–Б2 уже отремонтирована. Выберите другой проект или ожидание.",
          revealsAnswer: false,
        },
      };
    }
    if (action === "inverter" && session.state.assets.inverterUpgraded) {
      return {
        ...session,
        lastFeedback: {
          kind: "incorrect-step",
          title: "Инвертор уже улучшен",
          message: "Солнечный инверторный блок уже установлен в посёлке.",
          revealsAnswer: false,
        },
      };
    }
    if (action === "battery" && session.state.assets.batteryExpanded) {
      return {
        ...session,
        lastFeedback: {
          kind: "incorrect-step",
          title: "Батарея уже расширена",
          message: "Дополнительный аккумуляторный модуль уже смонтирован.",
          revealsAnswer: false,
        },
      };
    }
    const def = MISSION_CONFIG.upgrades[action];
    const availCable = session.state.cable + (session.productionPlan?.cable ?? 0);
    const availParts = session.state.parts + (session.productionPlan?.parts ?? 0);
    if (availCable + 1e-6 < def.cableCost || availParts + 1e-6 < def.partsCost) {
      return {
        ...session,
        lastFeedback: {
          kind: "incorrect-step",
          title: "Недостаточно материалов для проекта",
          message: `Для «${def.name}» требуется ${def.cableCost} кабеля и ${def.partsCost} деталей, доступно ${availCable.toFixed(2)} кабеля и ${availParts.toFixed(2)} деталей.`,
          rule: "Затраты проекта (c_cost, p_cost) не могут превышать запас склада и выпуск цеха 03.",
          checkedCondition: `c ≥ ${def.cableCost}, p ≥ ${def.partsCost}`,
          revealsAnswer: false,
        },
      };
    }
  }

  const optimalAction = session.dpResult.policy[0]?.action ?? null;
  const cand = session.dpResult.initialNode.candidates.find((c) => c.action === action);
  const isSub = action !== optimalAction || cand?.value === null;
  const doneDp: DpLearningSession<GridState> = {
    ...session.dpSession,
    rowIndex: session.dpSession.rows.length,
    complete: true,
  };
  return {
    ...session,
    dpSetupConfirmed: true,
    dpSession: doneDp,
    recoveryAction: action,
    shiftPreview: null,
    lastFeedback: {
      kind: isSub ? "feasible-suboptimal" : "accepted",
      title: isSub ? "Выбран неоптимальный или рискованный проект" : "Проект развития утверждён",
      message: action
        ? `Выбран проект «${MISSION_CONFIG.upgrades[action].name}».${cand?.value === null ? " Внимание: по прогнозу Беллмана этого недостаточно для прохождения 2-й смены!" : ""}`
        : "Материалы сохранены в резерв без строительства в этой смене.",
      revealsAnswer: false,
    },
  };
}

export function submitDieselSample(session: GameSession, rawX: string, rawVal: string): GameSession {
  const px = evaluateFormulaInput(rawX);
  if (!px.ok) {
    const { learning, feedback } = withLearningEvent(session, "diesel", {
      type: "submit-value",
      step: "diesel",
      rawValue: rawX,
    });
    return { ...session, learning, lastFeedback: feedback };
  }

  const pv = evaluateFormulaInput(rawVal, { x: px.value });
  if (!pv.ok) {
    const { learning, feedback } = withLearningEvent(session, "diesel", {
      type: "submit-value",
      step: "diesel",
      rawValue: rawVal,
    });
    return { ...session, learning, lastFeedback: feedback };
  }

  const model = {
    ...MISSION_CONFIG.diesel,
    lipschitzBound: session.dieselSession.lipschitzBound,
    searchTolerance: session.dieselSession.tolerance,
  };
  const result = submitBrokenLinesSample(session.dieselSession, px.value, pv.value, model, 0.003);
  const { learning, feedback } = withLearningEvent(
    session,
    "diesel",
    { type: "confirm-step", step: "diesel" },
    {
      accepted: result.accepted,
      message: result.message,
      rule: result.accepted ? undefined : "Внутренняя точка должна лежать строго в интервале и сопровождаться точным значением C(x) = (x−0,7)² + 0,4x + 0,03·sin(6πx).",
      inputSummary: `x = ${px.value.toFixed(4)}, C(x) = ${pv.value.toFixed(4)}`,
      checkedCondition: result.accepted ? undefined : "x ∈ (x_min; x_max) и |ввод − C(x)| ≤ 0,003",
      consequence: result.accepted ? undefined : "Точка не добавлена; топливо не изменено.",
    },
  );

  if (!result.accepted) {
    return { ...session, learning, lastFeedback: feedback };
  }

  let updated: GameSession = {
    ...session,
    dieselSession: result.session,
    dieselSuboptimalLoad: null,
    draftDieselX: result.session.nextPoint !== null ? result.session.nextPoint.toFixed(4) : "",
    learning,
    lastFeedback: feedback,
  };

  if (result.session.status === "converged") {
    updated = rebuildDownstreamFromLagrange(updated);
    updated = rebuildDpIfReady(updated);
  }
  return updated;
}

export function applySuboptimalDiesel(session: GameSession, rawX: string): GameSession {
  const px = evaluateFormulaInput(rawX);
  if (!px.ok) {
    const { learning, feedback } = withLearningEvent(session, "diesel", {
      type: "submit-value",
      step: "diesel",
      rawValue: rawX,
    });
    return { ...session, learning, lastFeedback: feedback };
  }
  const { lower, upper } = session.dieselSession.interval;
  if (px.value < lower - 1e-6 || px.value > upper + 1e-6) {
    const { learning, feedback } = withLearningEvent(
      session,
      "diesel",
      { type: "confirm-step", step: "diesel" },
      {
        accepted: false,
        message: `Выбранная мощность x=${px.value.toFixed(3)} выходит за допустимый диапазон [${lower.toFixed(3)}; ${upper.toFixed(3)}].`,
        rule: "Даже неоптимальный режим дизеля не может нарушать ограничение топлива.",
        inputSummary: `x = ${px.value.toFixed(3)}`,
        checkedCondition: `x ∈ [${lower.toFixed(3)}; ${upper.toFixed(3)}]`,
        consequence: "Режим не применён.",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  const { learning, feedback } = withLearningEvent(
    session,
    "diesel",
    { type: "confirm-step", step: "diesel" },
    {
      accepted: true,
      feasibleSuboptimal: true,
      message: `Применён допустимый неоптимальный режим дизеля x=${px.value.toFixed(4)}.`,
      consequence: "Бюджет энергии и расход топлива пересчитаны; проверьте влияние на распределение Лагранжа.",
    },
  );
  const updated = rebuildDownstreamFromLagrange({
    ...session,
    dieselSuboptimalLoad: px.value,
    learning,
    lastFeedback: feedback,
  });
  return rebuildDpIfReady(updated);
}

export function submitLagrangeStep(session: GameSession, formData: FormData): GameSession {
  const val = (key: string) => String(formData.get(key) ?? "").trim();
  const phase = session.lagrangeSession.phase;

  if (phase === "lagrangian") {
    const sign = val("sign");
    const constraint = val("constraint");
    if (!sign || !constraint) {
      const { learning, feedback } = withLearningEvent(session, "lagrange", {
        type: "submit-value",
        step: "lagrange",
        rawValue: "",
      });
      return { ...session, learning, lastFeedback: feedback };
    }
    const res = stepLagrange(session.lagrangeSession, {
      step: "lagrangian",
      multiplierSign: sign as "minus" | "plus",
      constraint: constraint as "sum-minus-energy" | "energy-minus-sum",
    });
    const { learning, feedback } = withLearningEvent(
      session,
      "lagrange",
      { type: "confirm-step", step: "lagrange" },
      {
        accepted: res.accepted,
        message: res.message,
        rule: res.accepted ? undefined : "Функция Лагранжа для максимизации: L = U − λ(Σe − E).",
        inputSummary: `Знак: ${sign}, ограничение: ${constraint}`,
        checkedCondition: "Соответствие знака λ правилу задачи максимизации",
      },
    );
    return { ...session, lagrangeSession: res.session, learning, lastFeedback: feedback };
  }

  if (phase === "derivatives") {
    const parts = val("numerators")
      .split(/[;,\s]+/)
      .filter(Boolean)
      .map((s) => evaluateFormulaInput(s));
    const offset = evaluateFormulaInput(val("offset"));
    const power = evaluateFormulaInput(val("power"));
    const coeff = evaluateFormulaInput(val("coefficient"));

    if (parts.length !== 3 || parts.some((p) => !p.ok) || !offset.ok || !power.ok || !coeff.ok) {
      const { learning, feedback } = withLearningEvent(
        session,
        "lagrange",
        { type: "confirm-step", step: "lagrange" },
        {
          accepted: false,
          message: "Введите три числителя весов (через запятую или пробел) и корректные числа для сдвига, степени и коэффициента при λ.",
          rule: "∂(wᵢ ln(1+eᵢ))/∂eᵢ = wᵢ / (1 + eᵢ)¹.",
          inputSummary: val("numerators") || "неполный ввод",
          checkedCondition: "Три конечных числа и параметры производной",
        },
      );
      return { ...session, learning, lastFeedback: feedback };
    }

    const nums = parts.map((p) => (p.ok ? p.value : 0)) as [number, number, number];
    const res = stepLagrange(session.lagrangeSession, {
      step: "derivatives",
      numerators: nums,
      denominatorOffset: offset.value,
      denominatorPower: power.value,
      multiplierCoefficient: coeff.value,
    });
    const { learning, feedback } = withLearningEvent(
      session,
      "lagrange",
      { type: "confirm-step", step: "lagrange" },
      {
        accepted: res.accepted,
        message: res.message,
        rule: res.accepted ? undefined : "Для отключённой линии вес равен 0; для подключённых линий: 5 (дома), 4 (насос), 3 (мастерская).",
        inputSummary: `Веса [${nums.join(", ")}], сдвиг ${offset.value}, степень ${power.value}, при λ: ${coeff.value}`,
      },
    );
    return { ...session, lagrangeSession: res.session, learning, lastFeedback: feedback };
  }

  if (phase === "lambda") {
    const pl = evaluateFormulaInput(val("lambda"));
    if (!pl.ok) {
      const { learning, feedback } = withLearningEvent(session, "lagrange", {
        type: "submit-value",
        step: "lagrange",
        rawValue: val("lambda"),
      });
      return { ...session, learning, lastFeedback: feedback };
    }
    const res = stepLagrange(session.lagrangeSession, { step: "lambda", value: pl.value });
    const { learning, feedback } = withLearningEvent(
      session,
      "lagrange",
      { type: "confirm-step", step: "lagrange" },
      {
        accepted: res.accepted,
        message: res.message,
        rule: res.accepted ? undefined : "Множитель λ удовлетворяет Σ clamp(wᵢ/λ − 1, 0, capᵢ) = min(E, Σcapᵢ).",
        inputSummary: `λ = ${pl.value.toFixed(4)}`,
        checkedCondition: "Баланс энергии при стационарных точках",
      },
    );
    return { ...session, lagrangeSession: res.session, learning, lastFeedback: feedback };
  }

  if (phase === "allocation") {
    const pr = evaluateFormulaInput(val("residential"));
    const pp = evaluateFormulaInput(val("pump"));
    const pw = evaluateFormulaInput(val("workshop"));
    if (!pr.ok || !pp.ok || !pw.ok) {
      const { learning, feedback } = withLearningEvent(session, "lagrange", {
        type: "submit-value",
        step: "lagrange",
        rawValue: !pr.ok ? val("residential") : !pp.ok ? val("pump") : val("workshop"),
      });
      return { ...session, learning, lastFeedback: feedback };
    }
    const alloc: EnergyAllocation = {
      residential: pr.value,
      pump: pp.value,
      workshop: pw.value,
    };
    const res = stepLagrange(session.lagrangeSession, { step: "allocation", value: alloc });
    const suboptimal = res.accepted && res.session.completion === "feasible-suboptimal";
    const { learning, feedback } = withLearningEvent(
      session,
      "lagrange",
      { type: "confirm-step", step: "lagrange" },
      {
        accepted: res.accepted,
        feasibleSuboptimal: suboptimal,
        message: res.message,
        rule: res.accepted ? undefined : "Должны выполняться пределы 0 ≤ eᵢ ≤ capᵢ (0 для отключённых линий) и Σeᵢ ≤ E.",
        inputSummary: `Дома=${pr.value.toFixed(2)}, Насос=${pp.value.toFixed(2)}, Мастерская=${pw.value.toFixed(2)}`,
        checkedCondition: "Пределы линий и общий бюджет энергии",
        consequence: res.accepted
          ? "Мощность подана на объекты схемы и передана в мастерскую."
          : "Распределение не принято.",
      },
    );

    if (!res.accepted) {
      return { ...session, learning, lastFeedback: feedback };
    }

    const workshopEnergy = session.switches.workshop ? alloc.workshop : 0;
    const updated: GameSession = {
      ...session,
      lagrangeSession: res.session,
      allocation: alloc,
      simplexSetupConfirmed: false,
      simplexSession: createSimplexSession(createProductionSimplexProblem(session.state, workshopEnergy)),
      productionPlan: null,
      draftSimplexRow: "",
      draftSimplexCol: "",
      draftSimplexPivot: "",
      learning,
      lastFeedback: feedback,
    };
    return rebuildDpIfReady(updated);
  }

  return session;
}

export function confirmSimplexSetup(session: GameSession, formData: FormData): GameSession {
  const wC = evaluateFormulaInput(String(formData.get("objC") ?? ""));
  const wP = evaluateFormulaInput(String(formData.get("objP") ?? ""));
  const hasCable = formData.get("c_cable") === "on";
  const hasEnergy = formData.get("c_energy") === "on";
  const hasMetal = formData.get("c_metal") === "on";
  const hasComp = formData.get("c_comp") === "on";
  const hasWaterDistractor = formData.get("c_water") === "on";

  if (hasWaterDistractor) {
    return addExtraParameter(session, "simplex", "запас воды", session.state.water.toFixed(2));
  }
  if (!wC.ok || !wP.ok) {
    const { learning, feedback } = withLearningEvent(session, "simplex", {
      type: "submit-value",
      step: "simplex",
      rawValue: !wC.ok ? String(formData.get("objC") ?? "") : String(formData.get("objP") ?? ""),
    });
    return { ...session, learning, lastFeedback: feedback };
  }

  const weightsOk = Math.abs(wC.value - 5) <= 1e-4 && Math.abs(wP.value - 4) <= 1e-4;
  const constraintsOk = hasCable && hasEnergy && hasMetal && hasComp;

  if (!weightsOk || !constraintsOk) {
    const { learning, feedback } = withLearningEvent(
      session,
      "simplex",
      { type: "confirm-step", step: "simplex" },
      {
        accepted: false,
        message: !weightsOk
          ? "Коэффициенты целевой функции 5c + 4p не совпадают с карточкой мастерской."
          : "Отметьте все четыре ограничения мастерской (лимит кабеля, энергия мастерской, металл и компоненты).",
        rule: "Максимизируем 5c + 4p при c ≤ 1, c + p ≤ m, 2c + p ≤ металл, c + 2p ≤ компоненты.",
        inputSummary: `Z = ${wC.value}c + ${wP.value}p`,
        checkedCondition: "Полнота и точность модели мастерской",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  const workshopEnergy = getWorkshopEnergyForSimplex(session);
  const simplexSession = createSimplexSession(createProductionSimplexProblem(session.state, workshopEnergy));
  const { learning, feedback } = withLearningEvent(
    session,
    "simplex",
    { type: "confirm-step", step: "simplex" },
    {
      accepted: true,
      message:
        simplexSession.status === "optimal"
          ? "Модель собрана; таблица уже в оптимуме (например, энергия мастерской равна 0). Подтвердите выпуск."
          : "Симплекс-модель собрана. Выберите разрешающую клетку в таблице и выполните pivot.",
    },
  );
  return {
    ...session,
    simplexSetupConfirmed: true,
    simplexSession,
    learning,
    lastFeedback: feedback,
  };
}

export function selectSimplexCellDraft(session: GameSession, row: number, col: number): GameSession {
  const pivot = session.simplexSession.tableau[row]?.[col];
  const { learning, feedback } = withLearningEvent(session, "simplex", {
    type: "select-pivot",
    row,
    column: col,
  });
  return {
    ...session,
    draftSimplexRow: String(row),
    draftSimplexCol: String(col),
    draftSimplexPivot: pivot !== undefined ? pivot.toFixed(3) : "",
    learning,
    lastFeedback: feedback,
  };
}

export function submitSimplexPivot(session: GameSession, formData: FormData): GameSession {
  const pCol = evaluateFormulaInput(String(formData.get("column") ?? ""));
  const pRow = evaluateFormulaInput(String(formData.get("row") ?? ""));
  const pPivot = evaluateFormulaInput(String(formData.get("pivot") ?? ""));

  if (!pCol.ok || !pRow.ok || !pPivot.ok) {
    const { learning, feedback } = withLearningEvent(session, "simplex", {
      type: "submit-value",
      step: "simplex",
      rawValue: !pCol.ok
        ? String(formData.get("column") ?? "")
        : !pRow.ok
          ? String(formData.get("row") ?? "")
          : String(formData.get("pivot") ?? ""),
    });
    return { ...session, learning, lastFeedback: feedback };
  }

  const col = Math.round(pCol.value);
  const row = Math.round(pRow.value);
  const expectedPivot = session.simplexSession.tableau[row]?.[col];

  if (expectedPivot === undefined || Math.abs(expectedPivot - pPivot.value) > 0.01) {
    const { learning, feedback } = withLearningEvent(
      session,
      "simplex",
      { type: "confirm-step", step: "simplex" },
      {
        accepted: false,
        message: "Введённый разрешающий элемент не совпадает с элементом таблицы на пересечении строки и столбца.",
        rule: "Разрешающий элемент берётся из ячейки [строка][столбец] текущей таблицы.",
        inputSummary: `строка ${row}, столбец ${col}, элемент ${pPivot.value}`,
        checkedCondition: "Точное чтение элемента симплекс-таблицы",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  const expected = getNextPivot(session.simplexSession);
  const result = stepSimplex(session.simplexSession, col, row);
  const { learning, feedback } = withLearningEvent(
    session,
    "simplex",
    { type: "confirm-step", step: "simplex" },
    {
      accepted: result.accepted,
      message: result.message,
      rule: result.accepted
        ? undefined
        : expected.kind === "pivot" && col !== expected.enteringColumn
          ? "Входящая переменная выбирается по наиболее отрицательному коэффициенту в индексной строке Z."
          : "Выходящая строка определяется по минимальному отношению b / aᵢⱼ среди строк с aᵢⱼ > 0.",
      inputSummary: `столбец ${col}, строка ${row}, pivot=${pPivot.value.toFixed(3)}`,
      checkedCondition: "Критерий входа и ratio test симплекс-метода",
    },
  );

  if (!result.accepted) {
    return { ...session, learning, lastFeedback: feedback };
  }

  return {
    ...session,
    simplexSession: result.session,
    draftSimplexRow: "",
    draftSimplexCol: "",
    draftSimplexPivot: "",
    learning,
    lastFeedback: feedback,
  };
}

export function submitProductionPlan(session: GameSession, formData: FormData): GameSession {
  const pc = evaluateFormulaInput(String(formData.get("cable") ?? ""));
  const pp = evaluateFormulaInput(String(formData.get("parts") ?? ""));
  if (!pc.ok || !pp.ok) {
    const { learning, feedback } = withLearningEvent(session, "simplex", {
      type: "submit-value",
      step: "simplex",
      rawValue: !pc.ok ? String(formData.get("cable") ?? "") : String(formData.get("parts") ?? ""),
    });
    return { ...session, learning, lastFeedback: feedback };
  }

  const candidate: ProductionPlan = { cable: pc.value, parts: pp.value };
  const workshopEnergy = getWorkshopEnergyForSimplex(session);
  const testResult = previewShift(session.state, {
    dieselLoad: getActiveDieselLoad(session) ?? getDieselInterval(session.state).minimum,
    batteryDelta: session.batteryDelta,
    switches: session.switches,
    energy: session.allocation ?? { residential: 0, pump: 0, workshop: workshopEnergy },
    production: candidate,
    recoveryAction: null,
  });

  // Check only non-production issues? No, check production constraints explicitly!
  const failedProd = testResult.productionConstraints.filter((c) => !c.satisfied);
  if (candidate.cable < -1e-6 || candidate.parts < -1e-6 || failedProd.length > 0) {
    const msg =
      failedProd.length > 0
        ? failedProd.map((c) => `${c.expression}: ${c.used.toFixed(2)} > ${c.available.toFixed(2)}`).join("; ")
        : "Объёмы выпуска должны быть неотрицательными.";
    const { learning, feedback } = withLearningEvent(
      session,
      "simplex",
      { type: "confirm-step", step: "simplex" },
      {
        accepted: false,
        message: `План выпуска нарушает ограничения мастерской: ${msg}`,
        rule: "Допустимый выпуск обязан укладываться в c ≤ 1, c + p ≤ m, металл и компоненты.",
        inputSummary: `c = ${candidate.cable.toFixed(3)}, p = ${candidate.parts.toFixed(3)}`,
        checkedCondition: "Неотрицательность и все 4 ограничения таблицы",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  const sol = getSimplexSolution(session.simplexSession);
  const optZ = sol?.objectiveValue ?? 0;
  const subZ = 5 * candidate.cable + 4 * candidate.parts;
  const suboptimal = subZ < optZ - 0.02;

  const { learning, feedback } = withLearningEvent(
    session,
    "simplex",
    { type: "confirm-step", step: "simplex" },
    {
      accepted: true,
      feasibleSuboptimal: suboptimal,
      message: suboptimal
        ? `План (кабель ${candidate.cable.toFixed(2)}, запчасти ${candidate.parts.toFixed(2)}) допустим, но даёт меньше материалов (Z=${subZ.toFixed(2)} < ${optZ.toFixed(2)}). Проверьте, хватит ли на ремонт!`
        : `Оптимальный выпуск (кабель ${candidate.cable.toFixed(2)}, запчасти ${candidate.parts.toFixed(2)}) передан на склад и в модель DP.`,
    },
  );

  return rebuildDpIfReady({
    ...session,
    productionPlan: candidate,
    learning,
    lastFeedback: feedback,
  });
}

export function confirmDpSetup(session: GameSession, formData: FormData): GameSession {
  const terminalRule = String(formData.get("terminalRule") ?? "");
  const horizonRule = String(formData.get("horizonRule") ?? "");
  if (terminalRule !== "win-2q" || horizonRule !== "two-shifts") {
    const { learning, feedback } = withLearningEvent(
      session,
      "dp",
      { type: "confirm-step", step: "dp" },
      {
        accepted: false,
        message: "Проверьте терминальное условие победы (исправное ответвление, вода ≥ 1,5, комфорт ≥ 3) и горизонт планирования (2 смены).",
        rule: "На конце 2-й смены выигрышные состояния оцениваются по комфорту 2Q, а проигрышные получают −∞.",
        inputSummary: `правило=${terminalRule || "не выбрано"}, горизонт=${horizonRule || "не выбран"}`,
        checkedCondition: "Соответствие постановке динамического программирования",
      },
    );
    return { ...session, learning, lastFeedback: feedback };
  }

  const { learning, feedback } = withLearningEvent(
    session,
    "dp",
    { type: "confirm-step", step: "dp" },
    {
      accepted: true,
      message: "Постановка DP подтверждена. Заполните строки таблицы Беллмана снизу вверх.",
    },
  );
  return { ...session, dpSetupConfirmed: true, learning, lastFeedback: feedback };
}

export function submitDpRow(session: GameSession, formData: FormData): GameSession {
  const rawVal = String(formData.get("value") ?? "").trim();
  const rawAction = String(formData.get("action") ?? "").trim();

  let submittedVal: number | null = null;
  if (rawVal !== "" && rawVal !== "-inf" && rawVal !== "-∞" && rawVal !== "−∞") {
    const parsed = evaluateFormulaInput(rawVal);
    if (!parsed.ok) {
      const { learning, feedback } = withLearningEvent(session, "dp", {
        type: "submit-value",
        step: "dp",
        rawValue: rawVal,
      });
      return { ...session, learning, lastFeedback: feedback };
    }
    submittedVal = parsed.value;
  }

  const result = stepDynamicProgramming(session.dpSession, submittedVal, rawAction || null);
  const { learning, feedback } = withLearningEvent(
    session,
    "dp",
    { type: "confirm-step", step: "dp" },
    {
      accepted: result.accepted,
      message: result.message,
      rule: result.accepted ? undefined : "Уравнение Беллмана: Vₜ(S) = maxₐ [ r(S, a) + Vₜ₊₁(S') ].",
      inputSummary: `V=${submittedVal === null ? "−∞" : submittedVal}, действие=${rawAction || "нет"}`,
      checkedCondition: "Максимум суммы немедленной награды и продолжения",
    },
  );

  return {
    ...session,
    dpSession: result.session,
    learning,
    lastFeedback: feedback,
  };
}

export function selectRecoveryAction(session: GameSession, value: string): GameSession {
  const action: RecoveryAction =
    value === "repair" || value === "inverter" || value === "battery" ? value : null;
  const optimalAction = session.dpResult.policy[0]?.action ?? null;
  const isSuboptimal = session.dpSession.complete && action !== optimalAction;

  return {
    ...session,
    recoveryAction: action,
    shiftPreview: null,
    lastFeedback: {
      kind: isSuboptimal ? "feasible-suboptimal" : "accepted",
      title: isSuboptimal ? "Выбран неоптимальный план восстановления" : "Действие восстановления выбрано",
      message: isSuboptimal
        ? "Это действие отличается от оптимальной стратегии DP — проверьте его последствия в предпросмотре смены."
        : "Действие записано в решение смены; рассчитайте предпросмотр, чтобы проверить баланс.",
      revealsAnswer: false,
    },
  };
}

export function collectShiftDecisions(session: GameSession): ShiftDecisions | null {
  const dieselLoad = getActiveDieselLoad(session);
  if (
    dieselLoad === null ||
    session.lagrangeSession.phase !== "complete" ||
    !session.allocation ||
    !session.productionPlan ||
    !session.dpSession.complete
  ) {
    return null;
  }
  return {
    dieselLoad,
    batteryDelta: session.batteryDelta,
    switches: { ...session.switches },
    energy: { ...session.allocation },
    production: { ...session.productionPlan },
    recoveryAction: session.recoveryAction,
  };
}

export function previewCurrentShift(session: GameSession): GameSession {
  const decisions = collectShiftDecisions(session);
  if (!decisions) {
    return {
      ...session,
      lastFeedback: {
        kind: "incorrect-step",
        title: "Сначала завершите все четыре метода",
        message: "Для предпросмотра смены нужны решения генератора, распределения Лагранжа, выпуска мастерской и таблицы DP.",
        revealsAnswer: false,
      },
    };
  }
  const preview = previewShift(session.state, decisions);
  return {
    ...session,
    shiftPreview: preview,
    lastFeedback: {
      kind: preview.canApply ? (preview.warnings.length ? "feasible-suboptimal" : "accepted") : "incorrect-step",
      title: preview.canApply ? "Предпросмотр смены рассчитан" : "В плане смены есть ошибки",
      message: preview.canApply
        ? preview.warnings[0] ?? "Все ограничения выполнены. Сверьте итоги ресурсов и подтвердите фиксацию смены."
        : preview.errors.join(" "),
      revealsAnswer: false,
    },
  };
}

export function clearShiftPreview(session: GameSession): GameSession {
  return {
    ...session,
    shiftPreview: null,
    lastFeedback: {
      kind: "accepted",
      title: "Режим редактирования",
      message: "Предпросмотр сброшен; вы можете скорректировать любое решение до фиксации смены.",
      revealsAnswer: false,
    },
  };
}

function buildShiftDiffs(prev: GridState, next: GridState, result: ShiftResult): string[] {
  const diffs: string[] = [
    `Топливо: ${prev.fuel.toFixed(2)} → ${next.fuel.toFixed(2)} (расход дизеля при x=${(result.dieselEnergy - 2) / 8 < 0 ? 0 : ((result.dieselEnergy - 2) / 8).toFixed(3)}).`,
    `Вода: ${prev.water.toFixed(2)} → ${next.water.toFixed(2)} (насос +${result.waterAdded.toFixed(2)}, расход −${result.waterConsumed.toFixed(2)}).`,
    `Заряд батареи: ${prev.batteryCharge.toFixed(2)} → ${next.batteryCharge.toFixed(2)} из ${next.batteryCapacity.toFixed(2)}.`,
    `Материалы на складе: металл ${next.metal.toFixed(2)}, компоненты ${next.components.toFixed(2)}, кабель ${next.cable.toFixed(2)}, запчасти ${next.parts.toFixed(2)}.`,
    `Комфорт посёлка: ${prev.comfort} → ${next.comfort} из 5.`,
  ];
  if (prev.assets.branchDamaged && !next.assets.branchDamaged) {
    diffs.push("Ответвление к двум жилым блокам отремонтировано! Включите его выключатель на схеме или в панели подстанции.");
  }
  if (!prev.assets.inverterUpgraded && next.assets.inverterUpgraded) {
    diffs.push("Инвертор улучшен: солнечная выработка увеличена на +0,5.");
  }
  if (!prev.assets.batteryExpanded && next.assets.batteryExpanded) {
    diffs.push("Аккумулятор расширен: ёмкость увеличена до 2,5, пропускная способность за смену до 0,8.");
  }
  return diffs;
}

export function commitCurrentShift(session: GameSession): { session: GameSession; committed: boolean } {
  if (!session.shiftPreview || !session.shiftPreview.canApply) {
    return {
      committed: false,
      session: {
        ...session,
        lastFeedback: {
          kind: "incorrect-step",
          title: "Нет допустимого предпросмотра",
          message: "Сначала рассчитайте допустимый предпросмотр смены.",
          revealsAnswer: false,
        },
      },
    };
  }

  try {
    const prev = session.state;
    const preview = session.shiftPreview;
    const nextState = applyShift(prev, preview);
    const diffs = buildShiftDiffs(prev, nextState, preview);
    const history: ShiftHistoryEntry[] = [
      ...session.history,
      { shiftNumber: preview.shiftNumber, result: preview, diffs },
    ];
    const status = getMissionStatus(nextState);

    if (status.kind === "ongoing") {
      return {
        committed: true,
        session: createGameSession(nextState, history, diffs, session.learning),
      };
    }

    return {
      committed: true,
      session: {
        ...session,
        state: nextState,
        switches: { ...nextState.assets.switches },
        shiftPreview: null,
        history,
        shiftDiffs: diffs,
        lastFeedback: {
          kind: status.kind === "won" ? "accepted" : "incorrect-step",
          title: status.kind === "won" ? "Миссия выполнена!" : "Миссия завершена поражением",
          message:
            status.kind === "won"
              ? "Электроснабжение посёлка восстановлено, вода и комфорт удержаны выше порогов."
              : "Ознакомьтесь с отчётом и причинной цепочкой на экране итогов.",
          revealsAnswer: false,
        },
      },
    };
  } catch (error) {
    return {
      committed: false,
      session: {
        ...session,
        lastFeedback: {
          kind: "incorrect-step",
          title: "Ошибка фиксации",
          message: error instanceof Error ? error.message : "Не удалось применить смену.",
          revealsAnswer: false,
        },
      },
    };
  }
}
