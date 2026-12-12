import { solveBrokenLinesToEnd } from "./brokenLines.ts";
import { solveLagrangeToEnd } from "./lagrange.ts";
import { solveProductionPlanToEnd } from "./simplex.ts";
import { MISSION_CONFIG } from "../domain/mission.ts";
import { getMissionStatus, getReactorInterval, getStateKey } from "../domain/model.ts";
import { previewTransition } from "../domain/transition.ts";
import type {
  BuildingId,
  ColonyState,
  CycleActions,
  MissionConfig,
  TurnResult,
} from "../domain/types.ts";

export interface DpTransition<State> {
  nextState: State;
  reward: number;
  transitionResult?: TurnResult;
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
  transitionResult?: TurnResult;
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
}

export interface DpLearningSession<State> {
  rows: DpLearningRow<State>[];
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
  rowNumber: number;
  totalRows: number;
}

/** Solves V_t(S)=max_a[r(S,a)+V_(t+1)(T(S,a))] on the reachable state graph. */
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

export function createDpLearningSession<State, Action>(
  result: DpResult<State, Action>,
  tolerance: number = 1e-9,
): DpLearningSession<State> {
  const rows: DpLearningRow<State>[] = result.nodes.map((node) => ({
    stage: node.stage,
    state: node.state,
    stateKey: node.stateKey,
    expectedValue: node.value,
    expectedActionKey: node.selectedActionKey,
    candidateActionKeys: node.candidates.map((candidate) => candidate.actionKey),
  }));

  return { rows, rowIndex: 0, attempts: 0, history: [], tolerance, complete: rows.length === 0 };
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
    rowNumber: session.rowIndex + 1,
    totalRows: session.rows.length,
  };
}

/** Checks a Bellman table entry and advances only when value and selected action are correct. */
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
    return { accepted: false, message: "Не найдена текущая ячейка таблицы.", session };
  }

  const valueCorrect =
    submittedValue === null
      ? row.expectedValue === null
      : row.expectedValue !== null &&
        Number.isFinite(submittedValue) &&
        Math.abs(submittedValue - row.expectedValue) <= session.tolerance;
  const actionCorrect = submittedActionKey === row.expectedActionKey;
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
      message: "Проверьте значения переходов, награду за действие и базовое условие Беллмана.",
      session: record(false),
    };
  }
  if (!actionCorrect) {
    return {
      accepted: false,
      message: "Значение таблицы верно, но выбранное действие не даёт максимум для этого состояния.",
      session: record(false),
    };
  }

  const rowIndex = session.rowIndex + 1;
  const complete = rowIndex >= session.rows.length;
  return {
    accepted: true,
    message: complete ? "Таблица заполнена; оптимальный план можно восстановить." : "Ячейка Беллмана заполнена верно.",
    session: { ...record(true), rowIndex, complete },
  };
}

function optimalCycleActions(
  state: ColonyState,
  config: MissionConfig,
): Omit<CycleActions, "construction"> | null {
  const interval = getReactorInterval(state, config);
  if (!interval.feasible) return null;

  const reactorSearch = solveBrokenLinesToEnd(interval.minimum, interval.maximum, config.reactor);
  if (reactorSearch.status !== "converged" || !reactorSearch.best) return null;

  const reactorUnit = reactorSearch.best.x;
  const energyTotal = config.reactor.baseEnergy + config.reactor.energyPerReactorUnit * reactorUnit;
  const energySolution = solveLagrangeToEnd(energyTotal, config.energy.utilityWeights, config.numericTolerance);
  const production = solveProductionPlanToEnd(state, energySolution.allocation, config);
  if (!production.plan || production.session.status !== "optimal") return null;

  return {
    reactorUnit,
    energy: energySolution.allocation,
    production: production.plan,
  };
}

export function createColonyDpProblem(
  initialState: ColonyState,
  config: MissionConfig = MISSION_CONFIG,
): DpProblem<ColonyState, BuildingId | null> {
  const operationsCache = new Map<string, Omit<CycleActions, "construction"> | null>();

  const getOperations = (state: ColonyState): Omit<CycleActions, "construction"> | null => {
    const key = getStateKey(state);
    if (!operationsCache.has(key)) operationsCache.set(key, optimalCycleActions(state, config));
    return operationsCache.get(key) ?? null;
  };

  return {
    initialState,
    initialStage: initialState.completedCycles,
    horizon: config.totalCycles,
    tolerance: config.numericTolerance,
    stateKey: getStateKey,
    actionKey: (action) => action ?? "wait",
    actions: (state) => {
      if (getMissionStatus(state, config).kind !== "ongoing") return [];
      return [
        ...config.availableBuildings.filter((building) => !state.buildings[building]),
        null,
      ];
    },
    transition: (state, construction) => {
      const operations = getOperations(state);
      if (!operations) return null;
      const result = previewTransition(state, { ...operations, construction }, config);
      if (!result.canApply || !result.nextState) return null;
      return {
        nextState: result.nextState,
        reward: result.developmentPointsGained,
        transitionResult: result,
      };
    },
    terminalValue: (state) => (getMissionStatus(state, config).kind === "won" ? 0 : null),
  };
}

export function solveColonyDpToEnd(
  initialState: ColonyState,
  config: MissionConfig = MISSION_CONFIG,
): DpResult<ColonyState, BuildingId | null> {
  return solveDynamicProgramToEnd(createColonyDpProblem(initialState, config));
}

export function createColonyDpLearningSession(
  result: DpResult<ColonyState, BuildingId | null>,
  config: MissionConfig = MISSION_CONFIG,
): DpLearningSession<ColonyState> {
  return createDpLearningSession(result, config.numericTolerance);
}
