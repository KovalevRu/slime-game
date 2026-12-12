import { MISSION_CONFIG } from "../domain/mission.ts";
import type { ColonyState, EnergyAllocation, MissionConfig, ProductionPlan } from "../domain/types.ts";

export interface SimplexConstraint {
  name: string;
  coefficients: readonly number[];
  bound: number;
}

export interface SimplexProblem {
  variableNames: readonly string[];
  objective: readonly number[];
  constraints: readonly SimplexConstraint[];
}

export type SimplexStatus = "ready" | "optimal" | "unbounded" | "invalid" | "iteration-limit";

export interface SimplexSession {
  problem: SimplexProblem;
  tableau: number[][];
  basis: number[];
  variableNames: string[];
  iteration: number;
  pivotHistory: Array<{
    iteration: number;
    enteringColumn: number;
    leavingRow: number;
    enteringVariable: string;
    leavingVariable: string;
    pivotElement: number;
    ratio: number;
  }>;
  tolerance: number;
  maxIterations: number;
  status: SimplexStatus;
  message: string | null;
}

export type PivotSuggestion =
  | { kind: "optimal" }
  | { kind: "unbounded"; enteringColumn: number }
  | { kind: "pivot"; enteringColumn: number; leavingRow: number; pivotElement: number; ratio: number };

export interface SimplexStepResult {
  accepted: boolean;
  message: string;
  session: SimplexSession;
}

export interface SimplexSolution {
  objectiveValue: number;
  originalVariables: number[];
  slackVariables: number[];
}

function invalidSession(
  problem: SimplexProblem,
  tolerance: number,
  maxIterations: number,
  message: string,
): SimplexSession {
  return {
    problem,
    tableau: [],
    basis: [],
    variableNames: [...problem.variableNames],
    iteration: 0,
    pivotHistory: [],
    tolerance,
    maxIterations,
    status: "invalid",
    message,
  };
}

export function createSimplexSession(
  problem: SimplexProblem,
  tolerance = MISSION_CONFIG.numericTolerance,
  maxIterations = 100,
): SimplexSession {
  const variableCount = problem.objective.length;
  if (
    !Number.isFinite(tolerance) ||
    tolerance <= 0 ||
    !Number.isInteger(maxIterations) ||
    maxIterations < 1 ||
    variableCount === 0 ||
    problem.variableNames.length !== variableCount ||
    problem.objective.some((value) => !Number.isFinite(value)) ||
    problem.constraints.some(
      (constraint) =>
        constraint.coefficients.length !== variableCount ||
        !Number.isFinite(constraint.bound) ||
        constraint.bound < -tolerance ||
        constraint.coefficients.some((value) => !Number.isFinite(value)),
    )
  ) {
    return invalidSession(
      problem,
      tolerance,
      maxIterations,
      "Начальная симплекс-таблица должна быть конечной и иметь допустимое базисное решение (правая часть неотрицательна).",
    );
  }

  const constraintCount = problem.constraints.length;
  const variableNames = [
    ...problem.variableNames,
    ...problem.constraints.map((_, index) => `s${index + 1}`),
  ];
  const tableau = problem.constraints.map((constraint, rowIndex) => {
    const slackColumns = Array.from({ length: constraintCount }, (_, columnIndex) =>
      rowIndex === columnIndex ? 1 : 0,
    );
    return [...constraint.coefficients, ...slackColumns, Math.max(0, constraint.bound)];
  });
  tableau.push([
    ...problem.objective.map((coefficient) => -coefficient),
    ...Array.from({ length: constraintCount }, () => 0),
    0,
  ]);

  const session: SimplexSession = {
    problem,
    tableau,
    basis: problem.constraints.map((_, index) => variableCount + index),
    variableNames,
    iteration: 0,
    pivotHistory: [],
    tolerance,
    maxIterations,
    status: "ready",
    message: null,
  };

  return refreshStatus(session);
}

function refreshStatus(session: SimplexSession): SimplexSession {
  if (session.status === "invalid" || session.status === "iteration-limit") return session;
  const suggestion = getNextPivot(session);
  if (suggestion.kind === "optimal") return { ...session, status: "optimal", message: "Достигнут критерий оптимальности." };
  if (suggestion.kind === "unbounded") return { ...session, status: "unbounded", message: "Целевая функция не ограничена на допустимой области." };
  return { ...session, status: "ready", message: null };
}

export function getNextPivot(session: SimplexSession): PivotSuggestion {
  if (session.status === "invalid") return { kind: "optimal" };
  const objectiveRow = session.tableau[session.tableau.length - 1];
  if (!objectiveRow) return { kind: "optimal" };
  const rhsIndex = objectiveRow.length - 1;

  let enteringColumn = -1;
  let lowestReducedCost = -session.tolerance;
  for (let column = 0; column < rhsIndex; column += 1) {
    const coefficient = objectiveRow[column] ?? 0;
    if (coefficient < lowestReducedCost - session.tolerance) {
      lowestReducedCost = coefficient;
      enteringColumn = column;
    }
  }

  if (enteringColumn < 0) return { kind: "optimal" };

  let leavingRow = -1;
  let minimumRatio = Number.POSITIVE_INFINITY;
  for (let row = 0; row < session.tableau.length - 1; row += 1) {
    const values = session.tableau[row];
    if (!values) continue;
    const pivotColumnValue = values[enteringColumn] ?? 0;
    if (pivotColumnValue <= session.tolerance) continue;
    const rhs = values[rhsIndex] ?? 0;
    const ratio = Math.max(0, rhs) / pivotColumnValue;
    if (ratio < minimumRatio - session.tolerance) {
      minimumRatio = ratio;
      leavingRow = row;
    }
  }

  if (leavingRow < 0) return { kind: "unbounded", enteringColumn };
  const pivotRow = session.tableau[leavingRow];
  return {
    kind: "pivot",
    enteringColumn,
    leavingRow,
    pivotElement: pivotRow?.[enteringColumn] ?? 0,
    ratio: minimumRatio,
  };
}

function pivotTableau(session: SimplexSession, rowIndex: number, columnIndex: number): number[][] {
  const tableau = session.tableau.map((row) => [...row]);
  const pivotRow = tableau[rowIndex];
  if (!pivotRow) return tableau;
  const pivotElement = pivotRow[columnIndex];
  if (!pivotElement || Math.abs(pivotElement) <= session.tolerance) return tableau;

  tableau[rowIndex] = pivotRow.map((value) => value / pivotElement);
  const normalizedPivot = tableau[rowIndex];
  if (!normalizedPivot) return tableau;

  for (let row = 0; row < tableau.length; row += 1) {
    if (row === rowIndex) continue;
    const current = tableau[row];
    if (!current) continue;
    const factor = current[columnIndex] ?? 0;
    tableau[row] = current.map((value, column) => value - factor * (normalizedPivot[column] ?? 0));
  }

  return tableau;
}

/** Performs one pivot only when the submitted column and row match the simplex rules. */
export function stepSimplex(
  session: SimplexSession,
  enteringColumn: number,
  leavingRow: number,
): SimplexStepResult {
  if (session.status !== "ready") {
    return { accepted: false, message: session.message ?? "Симплекс-таблица не ожидает pivot.", session };
  }

  const expected = getNextPivot(session);
  if (expected.kind === "optimal") {
    const completed = { ...session, status: "optimal" as const, message: "Достигнут критерий оптимальности." };
    return { accepted: false, message: completed.message ?? "Оптимум достигнут.", session: completed };
  }
  if (expected.kind === "unbounded") {
    const unbounded = { ...session, status: "unbounded" as const, message: "В разрешающем столбце нет положительных элементов." };
    return { accepted: false, message: unbounded.message ?? "Задача не ограничена.", session: unbounded };
  }
  if (enteringColumn !== expected.enteringColumn) {
    return {
      accepted: false,
      message: "Сверьте индексную строку и выберите небазисную переменную с наиболее отрицательным коэффициентом.",
      session,
    };
  }
  if (leavingRow !== expected.leavingRow) {
    return {
      accepted: false,
      message: "Выполните ratio test по строкам с положительным элементом разрешающего столбца и выберите наименьшее неотрицательное отношение.",
      session,
    };
  }

  const basis = [...session.basis];
  const leavingVariableIndex = basis[leavingRow];
  basis[leavingRow] = enteringColumn;
  const next: SimplexSession = {
    ...session,
    tableau: pivotTableau(session, leavingRow, enteringColumn),
    basis,
    iteration: session.iteration + 1,
    pivotHistory: [
      ...session.pivotHistory,
      {
        iteration: session.iteration + 1,
        enteringColumn,
        leavingRow,
        enteringVariable: session.variableNames[enteringColumn] ?? `x${enteringColumn + 1}`,
        leavingVariable:
          leavingVariableIndex === undefined
            ? `row${leavingRow + 1}`
            : session.variableNames[leavingVariableIndex] ?? `x${leavingVariableIndex + 1}`,
        pivotElement: expected.pivotElement,
        ratio: expected.ratio,
      },
    ],
    message: null,
  };
  const refreshed = refreshStatus(next);

  if (refreshed.status === "ready" && refreshed.iteration >= refreshed.maxIterations) {
    const limited = {
      ...refreshed,
      status: "iteration-limit" as const,
      message: "Достигнут предел симплекс-итераций.",
    };
    return { accepted: true, message: "Pivot выполнен; достигнут предел итераций.", session: limited };
  }

  return {
    accepted: true,
    message:
      refreshed.status === "optimal"
        ? "Pivot выполнен; найден оптимум."
        : "Pivot выполнен. Перейдите к следующей таблице.",
    session: refreshed,
  };
}

export function getSimplexSolution(session: SimplexSession): SimplexSolution | null {
  if (session.status !== "optimal") return null;
  const values = Array.from({ length: session.variableNames.length }, () => 0);
  const rhsIndex = session.variableNames.length;

  session.basis.forEach((variableIndex, rowIndex) => {
    values[variableIndex] = session.tableau[rowIndex]?.[rhsIndex] ?? 0;
  });

  const originalVariables = values.slice(0, session.problem.objective.length);
  const slackVariables = values.slice(session.problem.objective.length);
  const objectiveValue = session.problem.objective.reduce(
    (sum, coefficient, index) => sum + coefficient * (originalVariables[index] ?? 0),
    0,
  );

  return { objectiveValue, originalVariables, slackVariables };
}

export function solveSimplexToEnd(sessionOrProblem: SimplexSession | SimplexProblem): SimplexSession {
  let session = "tableau" in sessionOrProblem
    ? sessionOrProblem
    : createSimplexSession(sessionOrProblem);

  while (session.status === "ready") {
    const suggestion = getNextPivot(session);
    if (suggestion.kind === "optimal") return { ...session, status: "optimal", message: "Достигнут критерий оптимальности." };
    if (suggestion.kind === "unbounded") return { ...session, status: "unbounded", message: "Целевая функция не ограничена на допустимой области." };
    const step = stepSimplex(session, suggestion.enteringColumn, suggestion.leavingRow);
    if (!step.accepted) return { ...session, status: "invalid", message: step.message };
    session = step.session;
  }

  return session;
}

export function createProductionSimplexProblem(
  state: ColonyState,
  energy: EnergyAllocation,
  config: MissionConfig = MISSION_CONFIG,
): SimplexProblem {
  const { production, buildings } = config;
  const foodLimit =
    production.baseFoodCapacity +
    energy.farm +
    (state.buildings.greenhouse ? buildings.greenhouse.foodCapacityBonus : 0);
  const kitLimit =
    production.baseKitCapacity +
    energy.factory +
    (state.buildings.workshop ? buildings.workshop.kitCapacityBonus : 0);

  return {
    variableNames: ["f", "k"],
    objective: [production.foodObjectiveWeight, production.kitsObjectiveWeight],
    constraints: [
      {
        name: "Запас воды",
        coefficients: [production.waterPerFood, production.waterPerKit],
        bound: state.resources.water,
      },
      {
        name: "Запас руды",
        coefficients: [production.orePerFood, production.orePerKit],
        bound: state.resources.ore,
      },
      { name: "Мощность фермы", coefficients: [1, 0], bound: foodLimit },
      { name: "Мощность завода", coefficients: [0, 1], bound: kitLimit },
    ],
  };
}

export function solveProductionPlanToEnd(
  state: ColonyState,
  energy: EnergyAllocation,
  config: MissionConfig = MISSION_CONFIG,
): { session: SimplexSession; plan: ProductionPlan | null; objectiveValue: number | null } {
  const session = solveSimplexToEnd(createProductionSimplexProblem(state, energy, config));
  const solution = getSimplexSolution(session);

  return {
    session,
    plan: solution
      ? { food: solution.originalVariables[0] ?? 0, kits: solution.originalVariables[1] ?? 0 }
      : null,
    objectiveValue: solution?.objectiveValue ?? null,
  };
}
