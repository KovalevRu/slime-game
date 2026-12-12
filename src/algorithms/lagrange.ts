import { MISSION_CONFIG } from "../domain/mission.ts";
import type { EnergyAllocation } from "../domain/types.ts";

export type UtilityWeights = readonly [number, number, number];

export interface LagrangeSolution {
  energy: number;
  weights: UtilityWeights;
  lambda: number;
  allocation: EnergyAllocation;
  marginalUtilities: EnergyAllocation;
  utility: number;
  activeVariables: readonly (keyof EnergyAllocation)[];
}

export interface AllocationCheck {
  feasible: boolean;
  optimal: boolean;
  totalEnergy: number;
  utility: number;
  errors: string[];
}

export type LagrangePhase = "lagrangian" | "derivatives" | "lambda" | "allocation" | "complete";

export interface LagrangeSession {
  energy: number;
  weights: UtilityWeights;
  phase: LagrangePhase;
  attempts: number;
  history: Array<{ input: LagrangeStepInput; accepted: boolean; message: string }>;
  allocationResult: AllocationCheck | null;
  completion: "incomplete" | "optimal" | "feasible-suboptimal";
}

export type LagrangeStepInput =
  | { step: "lagrangian"; multiplierSign: "minus" | "plus"; constraint: "sum-minus-energy" | "energy-minus-sum" }
  | {
      step: "derivatives";
      numerators: UtilityWeights;
      denominatorOffset: number;
      denominatorPower: number;
      multiplierCoefficient: number;
    }
  | { step: "lambda"; value: number }
  | { step: "allocation"; value: EnergyAllocation };

export interface LagrangeStepResult {
  accepted: boolean;
  message: string;
  session: LagrangeSession;
}

const allocationKeys = ["farm", "factory", "habitat"] as const;

function utility(allocation: EnergyAllocation, weights: UtilityWeights): number {
  return (
    weights[0] * Math.log1p(allocation.farm) +
    weights[1] * Math.log1p(allocation.factory) +
    weights[2] * Math.log1p(allocation.habitat)
  );
}

export function solveLagrangeToEnd(
  energy: number,
  weights: UtilityWeights = MISSION_CONFIG.energy.utilityWeights,
  tolerance: number = MISSION_CONFIG.numericTolerance,
): LagrangeSolution {
  if (!Number.isFinite(energy) || energy < 0) {
    throw new RangeError("Общий запас энергии должен быть конечным неотрицательным числом.");
  }
  if (weights.some((weight) => !Number.isFinite(weight) || weight <= 0)) {
    throw new RangeError("Веса полезности должны быть конечными положительными числами.");
  }

  let active = [0, 1, 2];
  let lambda = Math.max(...weights);

  if (energy > tolerance) {
    while (active.length > 0) {
      const activeWeightSum = active.reduce((sum, index) => sum + weights[index]!, 0);
      lambda = activeWeightSum / (energy + active.length);
      const belowZero = active.filter((index) => weights[index]! / lambda - 1 < -tolerance);
      if (belowZero.length === 0) break;
      active = active.filter((index) => !belowZero.includes(index));
    }
  } else {
    active = [];
  }

  const amounts = allocationKeys.map((_, index) =>
    active.includes(index) ? Math.max(0, weights[index]! / lambda - 1) : 0,
  ) as [number, number, number];
  const allocation: EnergyAllocation = {
    farm: amounts[0],
    factory: amounts[1],
    habitat: amounts[2],
  };
  const marginalUtilities: EnergyAllocation = {
    farm: weights[0] / (1 + allocation.farm),
    factory: weights[1] / (1 + allocation.factory),
    habitat: weights[2] / (1 + allocation.habitat),
  };

  return {
    energy,
    weights,
    lambda,
    allocation,
    marginalUtilities,
    utility: utility(allocation, weights),
    activeVariables: allocationKeys.filter((_, index) => active.includes(index)),
  };
}

export function checkEnergyAllocation(
  energy: number,
  allocation: EnergyAllocation,
  weights: UtilityWeights = MISSION_CONFIG.energy.utilityWeights,
  tolerance = MISSION_CONFIG.numericTolerance,
): AllocationCheck {
  const errors: string[] = [];
  const values = [allocation.farm, allocation.factory, allocation.habitat];
  const totalEnergy = values.reduce((sum, value) => sum + value, 0);

  if (!Number.isFinite(energy) || energy < 0 || values.some((value) => !Number.isFinite(value))) {
    errors.push("Энергия и её распределение должны быть конечными числами.");
  }
  if (values.some((value) => value < -tolerance)) {
    errors.push("Ни одному объекту нельзя выделить отрицательную энергию.");
  }
  if (Math.abs(totalEnergy - energy) > tolerance) {
    errors.push(`Сумма долей энергии должна равняться общему запасу ${energy}.`);
  }

  const feasible = errors.length === 0;
  const value = feasible ? utility(allocation, weights) : Number.NEGATIVE_INFINITY;
  const optimum = feasible ? solveLagrangeToEnd(energy, weights, tolerance) : null;
  const optimal = optimum !== null && value >= optimum.utility - tolerance;

  return { feasible, optimal, totalEnergy, utility: value, errors };
}

export function createLagrangeSession(
  energy: number,
  weights: UtilityWeights = MISSION_CONFIG.energy.utilityWeights,
): LagrangeSession {
  return {
    energy,
    weights,
    phase: "lagrangian",
    attempts: 0,
    history: [],
    allocationResult: null,
    completion: "incomplete",
  };
}

function recordAttempt(
  session: LagrangeSession,
  input: LagrangeStepInput,
  accepted: boolean,
  message: string,
  changes: Partial<LagrangeSession> = {},
): LagrangeStepResult {
  return {
    accepted,
    message,
    session: {
      ...session,
      ...changes,
      attempts: session.attempts + 1,
      history: [...session.history, { input, accepted, message }],
    },
  };
}

/** Checks a single learning step. Feasible but non-optimal allocations can still finish the exercise. */
export function stepLagrange(
  session: LagrangeSession,
  input: LagrangeStepInput,
  tolerance = MISSION_CONFIG.numericTolerance,
): LagrangeStepResult {
  if (session.phase === "complete") {
    return { accepted: false, message: "Задача уже завершена.", session };
  }
  if (input.step !== session.phase) {
    return { accepted: false, message: `Сейчас требуется шаг «${session.phase}».`, session };
  }

  const expected = solveLagrangeToEnd(session.energy, session.weights, tolerance);
  if (input.step === "lagrangian") {
    const correct = input.multiplierSign === "minus" && input.constraint === "sum-minus-energy";
    return recordAttempt(
      session,
      input,
      correct,
      correct
        ? "Функция Лагранжа записана с принятой формой ограничения энергии."
        : "Проверьте знак множителя λ и направление записи ограничения суммы энергии.",
      correct ? { phase: "derivatives" } : {},
    );
  }

  if (input.step === "derivatives") {
    const correct =
      input.numerators.length === session.weights.length &&
      input.numerators.every((weight, index) => Math.abs(weight - session.weights[index]!) <= tolerance) &&
      Math.abs(input.denominatorOffset - 1) <= tolerance &&
      Math.abs(input.denominatorPower - 1) <= tolerance &&
      Math.abs(input.multiplierCoefficient - 1) <= tolerance;
    return recordAttempt(
      session,
      input,
      correct,
      correct
        ? "Производные и условия стационарности записаны корректно."
        : "Проверьте производную логарифма и коэффициент при λ в каждом условии стационарности.",
      correct ? { phase: "lambda" } : {},
    );
  }

  if (input.step === "lambda") {
    const correct = Number.isFinite(input.value) && Math.abs(input.value - expected.lambda) <= tolerance * 10;
    return recordAttempt(
      session,
      input,
      correct,
      correct ? "Множитель λ найден." : "Это значение не удовлетворяет условиям стационарности и сумме энергии.",
      correct ? { phase: "allocation" } : {},
    );
  }

  const allocationResult = checkEnergyAllocation(session.energy, input.value, session.weights, tolerance);
  if (!allocationResult.feasible) {
    return recordAttempt(session, input, false, allocationResult.errors.join(" "));
  }

  const completion = allocationResult.optimal ? "optimal" : "feasible-suboptimal";
  const message = allocationResult.optimal
      ? "Допустимое оптимальное распределение энергии получено."
      : "Распределение допустимо, но не оптимально; его последствия можно сравнить в колонии.";
  return recordAttempt(session, input, true, message, {
    phase: "complete",
    allocationResult,
    completion,
  });
}
