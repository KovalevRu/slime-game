import { solveBrokenLinesToEnd } from "./brokenLines.ts";
import { solveLagrangeToEnd } from "./lagrange.ts";
import { solveProductionPlanToEnd } from "./simplex.ts";
import { getEnduranceShiftConfig } from "../domain/events.ts";
import { ENDURANCE_FORECAST_LENGTH, MISSION_CONFIG } from "../domain/mission.ts";
import {
  getDieselInterval,
  getEnergyCaps,
  getMissionStatus,
  getSolarEnergy,
  getStateKey,
} from "../domain/model.ts";
import { previewShift, simulateShiftExecution } from "../transitions/shift.ts";
import type {
  GridState,
  MissionConfig,
  RecoveryAction,
  ShiftDecisions,
  ShiftResult,
} from "../domain/types.ts";

export interface DpTransition<State> {
  nextState: State;
  reward: number;
  transitionResult?: ShiftResult;
}

export interface DpProblem<State, Action> {
  initialState: State;
  initialStage: number;
  horizon: number;
  tolerance: number;
  stateKey: (state: State) => string;
  actions: (state: State, stage: number) => readonly Action[];
  actionKey: (action: Action) => string;
  transition: (state: State, action: Action, stage: number) => DpTransition<State> | null;
  terminalValue: (state: State) => number | null;
}

export interface DpActionEvaluation<State, Action> {
  action: Action;
  actionKey: string;
  reward: number;
  nextState: State;
  nextStateKey: string;
  continuationValue: number | null;
  value: number | null;
  transitionResult?: ShiftResult;
}

export interface DpNode<State, Action> {
  stage: number;
  stateKey: string;
  state: State;
  value: number | null;
  candidates: DpActionEvaluation<State, Action>[];
  selectedAction: Action | null;
  selectedActionKey: string | null;
  terminal: boolean;
}

export interface DpPolicyStep<State, Action> {
  stage: number;
  state: State;
  action: Action;
  nextState: State;
}

export interface DpResult<State, Action> {
  feasible: boolean;
  initialValue: number | null;
  initialNode: DpNode<State, Action>;
  nodes: DpNode<State, Action>[];
  policy: DpPolicyStep<State, Action>[];
}

export interface DpLearningRow<State> {
  stage: number;
  state: State;
  stateKey: string;
  expectedValue: number | null;
  expectedActionKey: string | null;
  candidateActionKeys: string[];
  candidates: DpActionEvaluation<State, RecoveryAction>[];
}

export interface DpLearningSession<State> {
  rows: DpLearningRow<State>[];
  terminalNodes: DpNode<State, RecoveryAction>[];
  rowIndex: number;
  attempts: number;
  history: Array<{
    stage: number;
    stateKey: string;
    submittedValue: number | null;
    submittedActionKey: string | null;
    accepted: boolean;
  }>;
  tolerance: number;
  complete: boolean;
}

export interface DpStepResult<State> {
  accepted: boolean;
  message: string;
  session: DpLearningSession<State>;
}

export interface DpLearningPrompt<State> {
  stage: number;
  state: State;
  stateKey: string;
  candidateActionKeys: string[];
  candidates: DpActionEvaluation<State, RecoveryAction>[];
  rowNumber: number;
  totalRows: number;
}

export function solveDynamicProgramToEnd<State, Action>(
  problem: DpProblem<State, Action>,
): DpResult<State, Action> {
  const memo = new Map<string, DpNode<State, Action>>();
  const stateMemoKey = (stage: number, state: State): string => `${stage}::${problem.stateKey(state)}`;

  const solve = (state: State, stage: number): DpNode<State, Action> => {
    const key = stateMemoKey(stage, state);
    const cached = memo.get(key);
    if (cached) return cached;

    if (stage >= problem.horizon) {
      const terminalNode: DpNode<State, Action> = {
        stage,
        stateKey: problem.stateKey(state),
        state,
        value: problem.terminalValue(state),
        candidates: [],
        selectedAction: null,
        selectedActionKey: null,
        terminal: true,
      };
      memo.set(key, terminalNode);
      return terminalNode;
    }

    const candidates: DpActionEvaluation<State, Action>[] = [];
    for (const action of problem.actions(state, stage)) {
      const transition = problem.transition(state, action, stage);
      if (!transition || !Number.isFinite(transition.reward)) continue;

      const nextStateKey = problem.stateKey(transition.nextState);
      const continuation = solve(transition.nextState, stage + 1);
      candidates.push({
        action,
        actionKey: problem.actionKey(action),
        reward: transition.reward,
        nextState: transition.nextState,
        nextStateKey,
        continuationValue: continuation.value,
        value: continuation.value === null ? null : transition.reward + continuation.value,
        ...(transition.transitionResult ? { transitionResult: transition.transitionResult } : {}),
      });
    }

    let best: DpActionEvaluation<State, Action> | null = null;
    for (const candidate of candidates) {
      if (candidate.value === null) continue;
      if (best === null || best.value === null || candidate.value > best.value + problem.tolerance) {
        best = candidate;
      }
    }

    const node: DpNode<State, Action> = {
      stage,
      stateKey: problem.stateKey(state),
      state,
      value: best?.value ?? null,
      candidates,
      selectedAction: best?.action ?? null,
      selectedActionKey: best?.actionKey ?? null,
      terminal: false,
    };
    memo.set(key, node);
    return node;
  };

  const initialNode = solve(problem.initialState, problem.initialStage);
  const policy: DpPolicyStep<State, Action>[] = [];
  let node = initialNode;

  while (!node.terminal && node.selectedActionKey !== null) {
    const candidate = node.candidates.find((entry) => entry.actionKey === node.selectedActionKey);
    if (!candidate) break;
    const nextNode = memo.get(stateMemoKey(node.stage + 1, candidate.nextState));
    if (!nextNode) break;
    policy.push({ stage: node.stage, state: node.state, action: candidate.action, nextState: candidate.nextState });
    node = nextNode;
  }

  const nodes = [...memo.values()].sort(
    (left, right) => right.stage - left.stage || left.stateKey.localeCompare(right.stateKey),
  );

  return {
    feasible: initialNode.value !== null,
    initialValue: initialNode.value,
    initialNode,
    nodes,
    policy,
  };
}

export function createGridDpLearningSession(
  result: DpResult<GridState, RecoveryAction>,
  tolerance = 1e-4,
): DpLearningSession<GridState> {
  const allDecisionNodes = result.nodes.filter((node) => !node.terminal);
  let decisionNodes = allDecisionNodes;
  if (allDecisionNodes.length > 10) {
    const policyKeys = new Set(
      result.policy.map((step) => `${step.stage}::${getStateKey(step.state)}`),
    );
    policyKeys.add(`${result.initialNode.stage}::${result.initialNode.stateKey}`);
    const focused = allDecisionNodes.filter((n) => policyKeys.has(`${n.stage}::${n.stateKey}`));
    if (focused.length > 0) decisionNodes = focused;
  }
  const terminalNodes = result.nodes.filter((node) => node.terminal);
  const rows: DpLearningRow<GridState>[] = decisionNodes.map((node) => ({
    stage: node.stage,
    state: node.state,
    stateKey: node.stateKey,
    expectedValue: node.value,
    expectedActionKey: node.selectedActionKey,
    candidateActionKeys: node.candidates.map((candidate) => candidate.actionKey),
    candidates: node.candidates,
  }));

  return {
    rows,
    terminalNodes,
    rowIndex: 0,
    attempts: 0,
    history: [],
    tolerance,
    complete: rows.length === 0,
  };
}

export function getCurrentDpPrompt<State>(
  session: DpLearningSession<State>,
): DpLearningPrompt<State> | null {
  const row = session.rows[session.rowIndex];
  if (!row) return null;
  return {
    stage: row.stage,
    state: row.state,
    stateKey: row.stateKey,
    candidateActionKeys: [...row.candidateActionKeys],
    candidates: row.candidates,
    rowNumber: session.rowIndex + 1,
    totalRows: session.rows.length,
  };
}

export function stepDynamicProgramming<State>(
  session: DpLearningSession<State>,
  submittedValue: number | null,
  submittedActionKey: string | null,
): DpStepResult<State> {
  if (session.complete) {
    return { accepted: false, message: "Таблица Беллмана уже заполнена.", session };
  }

  const row = session.rows[session.rowIndex];
  if (!row) {
    return { accepted: false, message: "Не найдена текущая строка таблицы.", session };
  }

  const valueCorrect =
    submittedValue === null
      ? row.expectedValue === null
      : row.expectedValue !== null &&
        Number.isFinite(submittedValue) &&
        Math.abs(submittedValue - row.expectedValue) <= session.tolerance;
  const actionCorrect =
    row.expectedValue === null
      ? submittedActionKey === null || submittedActionKey === ""
      : submittedActionKey === row.expectedActionKey;

  const record = (accepted: boolean): DpLearningSession<State> => ({
    ...session,
    attempts: session.attempts + 1,
    history: [
      ...session.history,
      {
        stage: row.stage,
        stateKey: row.stateKey,
        submittedValue,
        submittedActionKey,
        accepted,
      },
    ],
  });

  if (!valueCorrect) {
    return {
      accepted: false,
      message:
        row.expectedValue === null
          ? "Для этого состояния ни одно действие не даёт победы на горизонте (оставьте V пустым для −∞)."
          : "Проверьте сумму награды за действие r(S, a) и продолжения V_{t+1}(S') по допустимым переходам.",
      session: record(false),
    };
  }
  if (!actionCorrect) {
    return {
      accepted: false,
      message: "Значение Vₜ(S) верно, но выбранное действие не даёт этот максимум.",
      session: record(false),
    };
  }

  const rowIndex = session.rowIndex + 1;
  const complete = rowIndex >= session.rows.length;
  return {
    accepted: true,
    message: complete
      ? "Таблица Беллмана заполнена; оптимальный план восстановления готов."
      : "Строка Беллмана заполнена верно.",
    session: { ...record(true), rowIndex, complete },
  };
}

export function optimalShiftOperations(
  state: GridState,
  config: MissionConfig = MISSION_CONFIG,
): Omit<ShiftDecisions, "recoveryAction"> | null {
  const interval = getDieselInterval(state, config);
  if (!interval.feasible) return null;

  const dieselSearch = solveBrokenLinesToEnd(interval.minimum, interval.maximum, config.diesel);
  if (dieselSearch.status !== "converged" || !dieselSearch.best) return null;

  const dieselLoad = dieselSearch.best.x;
  const dieselEnergy = config.diesel.baseEnergy + config.diesel.energyPerLoad * dieselLoad;
  const solarEnergy = getSolarEnergy(state, config);
  // Reference baseline keeps battery in reserve (ΔB = 0).
  const batteryDelta = 0;
  const energyBudget = dieselEnergy + solarEnergy - batteryDelta;

  const switches = {
    residential: true,
    branch: !state.assets.branchDamaged,
    pump: true,
    workshop: true,
  };
  const caps = getEnergyCaps(switches, config, state);
  const energySolution = solveLagrangeToEnd(
    energyBudget,
    config.lagrange.weights,
    [caps.residential, caps.pump, caps.workshop],
    config.numericTolerance,
  );
  const production = solveProductionPlanToEnd(state, energySolution.allocation.workshop, config);
  if (!production.plan || production.session.status !== "optimal") return null;

  return {
    dieselLoad,
    batteryDelta,
    switches,
    energy: energySolution.allocation,
    production: production.plan,
  };
}

export function createGridDpProblem(
  initialState: GridState,
  config: MissionConfig = MISSION_CONFIG,
  currentShiftOperations?: Omit<ShiftDecisions, "recoveryAction">,
): DpProblem<GridState, RecoveryAction> {
  const operationsCache = new Map<string, Omit<ShiftDecisions, "recoveryAction"> | null>();
  const initialKey = getStateKey(initialState);
  const horizon = config.totalShifts ?? initialState.completedShifts + ENDURANCE_FORECAST_LENGTH;
  const configs = new Map<number, MissionConfig>();
  const getConfig = (stage: number): MissionConfig => {
    if (!config.endurance || stage === initialState.completedShifts) return config;
    let future = configs.get(stage);
    if (!future) {
      future = getEnduranceShiftConfig(config.endurance.seed, stage);
      configs.set(stage, future);
    }
    return future;
  };

  const getOperations = (state: GridState, stage: number): Omit<ShiftDecisions, "recoveryAction"> | null => {
    if (stage === initialState.completedShifts && currentShiftOperations && getStateKey(state) === initialKey) {
      return currentShiftOperations;
    }
    const key = getStateKey(state);
    if (!operationsCache.has(key)) {
      operationsCache.set(key, optimalShiftOperations(state, getConfig(stage)));
    }
    return operationsCache.get(key) ?? null;
  };

  return {
    initialState,
    initialStage: initialState.completedShifts,
    horizon,
    tolerance: config.numericTolerance,
    stateKey: getStateKey,
    actionKey: (action) => action ?? "wait",
    actions: (state, stage) => {
      const shiftConfig = getConfig(stage);
      if (getMissionStatus(state, shiftConfig).kind !== "ongoing") return [];
      const avail = shiftConfig.availableUpgrades;
      const list: RecoveryAction[] = [];
      if (avail.includes("repair") && state.assets.branchDamaged) list.push("repair");
      if (avail.includes("inverter") && !state.assets.inverterUpgraded) list.push("inverter");
      if (avail.includes("battery") && !state.assets.batteryExpanded) list.push("battery");
      if (avail.includes("greenhouse") && !state.assets.greenhouseBuilt) list.push("greenhouse");
      if (avail.includes("purifier") && !state.assets.purifierBuilt) list.push("purifier");
      list.push(null);
      return list;
    },
    transition: (state, recoveryAction, stage) => {
      const operations = getOperations(state, stage);
      if (!operations) return null;
      const shiftConfig = getConfig(stage);
      const decisions = { ...operations, recoveryAction };
      const result = config.endurance
        ? simulateShiftExecution(state, decisions, shiftConfig)
        : previewShift(state, decisions, shiftConfig);
      if (!result.canApply || !result.nextState) return null;
      if (config.endurance && (result.status.kind === "lost" || (recoveryAction && !result.resilienceGained))) return null;
      return {
        nextState: result.nextState,
        reward: result.resilienceGained,
        transitionResult: result,
      };
    },
    terminalValue: (state) => {
      const status = getMissionStatus(state, config);
      if (config.endurance) {
        if (status.kind === "lost") return null;
        return 2 * state.comfort + Math.min(state.water, 3) + Math.min(state.fuel, 1.5) + state.batteryCharge;
      }
      if (status.kind !== "won") return null;
      return state.comfort * 2;
    },
  };
}

export function solveGridDpToEnd(
  initialState: GridState,
  config: MissionConfig = MISSION_CONFIG,
  currentShiftOperations?: Omit<ShiftDecisions, "recoveryAction">,
): DpResult<GridState, RecoveryAction> {
  return solveDynamicProgramToEnd(createGridDpProblem(initialState, config, currentShiftOperations));
}
