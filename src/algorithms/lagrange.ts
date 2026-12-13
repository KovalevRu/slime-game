import { MISSION_CONFIG } from "../domain/mission.ts";
import type { EnergyAllocation } from "../domain/types.ts";

export type UtilityTriplet = readonly [number, number, number];

export interface LagrangeSolution {
  energy: number;
  weights: UtilityTriplet;
  caps: UtilityTriplet;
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
  effectiveBudget: number;
  utility: number;
  errors: string[];
  warnings: string[];
}

export type LagrangePhase = "lagrangian" | "derivatives" | "lambda" | "allocation" | "complete";

export interface LagrangeSession {
  energy: number;
  weights: UtilityTriplet;
  caps: UtilityTriplet;
  phase: LagrangePhase;
  attempts: number;
  history: Array<{ input: LagrangeStepInput; accepted: boolean; message: string }>;
  allocationResult: AllocationCheck | null;
  completion: "incomplete" | "optimal" | "feasible-suboptimal";
}

export type LagrangeStepInput =
  | {
      step: "lagrangian";
      multiplierSign: "minus" | "plus";
      constraint: "sum-minus-energy" | "energy-minus-sum";
    }
  | {
      step: "derivatives";
      numerators: UtilityTriplet;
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

const allocationKeys = ["residential", "pump", "workshop"] as const;

function utility(allocation: EnergyAllocation, weights: UtilityTriplet): number {
  return (
    weights[0] * Math.log1p(allocation.residential) +
    weights[1] * Math.log1p(allocation.pump) +
    weights[2] * Math.log1p(allocation.workshop)
  );
}

/** Exact KKT solver for sum w_i * ln(1 + e_i) subject to 0 <= e_i <= cap_i, sum e_i <= energy. */
export function solveLagrangeToEnd(
  energy: number,
  weights: UtilityTriplet = MISSION_CONFIG.lagrange.weights,
  caps: UtilityTriplet = MISSION_CONFIG.lagrange.caps,
  tolerance: number = MISSION_CONFIG.numericTolerance,
): LagrangeSolution {
  if (!Number.isFinite(energy) || energy < 0) {
    throw new RangeError("Бюджет энергии должен быть конечным неотрицательным числом.");
  }
  if (weights.some((weight) => !Number.isFinite(weight) || weight <= 0)) {
    throw new RangeError("Веса полезности должны быть конечными положительными числами.");
  }
  if (caps.some((cap) => !Number.isFinite(cap) || cap < 0)) {
    throw new RangeError("Пределы потребителей должны быть конечными неотрицательными числами.");
  }

  const totalCap = caps[0] + caps[1] + caps[2];
  let lambda = Math.max(...weights);
  let amounts: [number, number, number] = [0, 0, 0];

  if (energy <= tolerance || totalCap <= tolerance) {
    amounts = [0, 0, 0];
  } else if (energy >= totalCap - tolerance) {
    lambda = 0;
    amounts = [caps[0], caps[1], caps[2]];
  } else {
    let low = 1e-9;
    let high = Math.max(...weights) + 1;
    for (let iter = 0; iter < 100; iter += 1) {
      const mid = (low + high) / 2;
      const sum =
        Math.min(caps[0], Math.max(0, weights[0] / mid - 1)) +
        Math.min(caps[1], Math.max(0, weights[1] / mid - 1)) +
        Math.min(caps[2], Math.max(0, weights[2] / mid - 1));
      if (sum > energy) low = mid;
      else high = mid;
    }
    lambda = (low + high) / 2;
    amounts = [
      Math.min(caps[0], Math.max(0, weights[0] / lambda - 1)),
      Math.min(caps[1], Math.max(0, weights[1] / lambda - 1)),
      Math.min(caps[2], Math.max(0, weights[2] / lambda - 1)),
    ];
  }

  const allocation: EnergyAllocation = {
    residential: amounts[0],
    pump: amounts[1],
    workshop: amounts[2],
  };
  const marginalUtilities: EnergyAllocation = {
    residential: caps[0] > 0 ? weights[0] / (1 + allocation.residential) : 0,
    pump: caps[1] > 0 ? weights[1] / (1 + allocation.pump) : 0,
    workshop: caps[2] > 0 ? weights[2] / (1 + allocation.workshop) : 0,
  };

  return {
    energy,
    weights,
    caps,
    lambda,
    allocation,
    marginalUtilities,
    utility: utility(allocation, weights),
    activeVariables: allocationKeys.filter((_, index) => caps[index]! > tolerance && amounts[index]! > tolerance),
  };
}

export function checkEnergyAllocation(
  energy: number,
  allocation: EnergyAllocation,
  weights: UtilityTriplet = MISSION_CONFIG.lagrange.weights,
  caps: UtilityTriplet = MISSION_CONFIG.lagrange.caps,
  tolerance = 0.015,
): AllocationCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const values = [allocation.residential, allocation.pump, allocation.workshop];
  const labels = ["Жилой сектор (h)", "Водяная станция (w)", "Мастерская (m)"];
  const totalEnergy = values.reduce((sum, value) => sum + value, 0);
  const totalCap = caps[0] + caps[1] + caps[2];
  const effectiveBudget = Math.min(Math.max(0, energy), totalCap);

  if (!Number.isFinite(energy) || energy < 0 || values.some((value) => !Number.isFinite(value))) {
    errors.push("Бюджет энергии и доли потребителей должны быть конечными числами.");
  }
  values.forEach((value, idx) => {
    if (value < -1e-6) {
      errors.push(`${labels[idx]}: нельзя выделить отрицательную энергию.`);
    }
    if (value > caps[idx]! + 1e-4) {
      errors.push(
        caps[idx]! <= 1e-6
          ? `${labels[idx]}: линия отключена (предел 0), подача энергии невозможна.`
          : `${labels[idx]}: превышен предел потребителя (${value.toFixed(2)} > ${caps[idx]}).`,
      );
    }
  });
  if (totalEnergy > energy + 0.005) {
    errors.push(`Сумма долей (${totalEnergy.toFixed(3)}) превышает доступный бюджет ${energy.toFixed(3)}.`);
  }

  const feasible = errors.length === 0;
  const value = feasible ? utility(allocation, weights) : Number.NEGATIVE_INFINITY;
  const optimum = feasible ? solveLagrangeToEnd(energy, weights, caps, MISSION_CONFIG.numericTolerance) : null;

  if (feasible && totalEnergy + 0.05 < effectiveBudget) {
    warnings.push(`Недоиспользовано ${(effectiveBudget - totalEnergy).toFixed(2)} доступной энергии.`);
  }

  const optimal =
    optimum !== null &&
    value >= optimum.utility - tolerance &&
    Math.abs(totalEnergy - effectiveBudget) <= 0.05;

  return { feasible, optimal, totalEnergy, effectiveBudget, utility: value, errors, warnings };
}

export function createLagrangeSession(
  energy: number,
  caps: UtilityTriplet = MISSION_CONFIG.lagrange.caps,
  weights: UtilityTriplet = MISSION_CONFIG.lagrange.weights,
): LagrangeSession {
  return {
    energy,
    weights,
    caps,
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

export function stepLagrange(
  session: LagrangeSession,
  input: LagrangeStepInput,
): LagrangeStepResult {
  if (session.phase === "complete") {
    return { accepted: false, message: "Распределение уже выполнено.", session };
  }
  if (input.step !== session.phase) {
    return { accepted: false, message: `Сейчас требуется шаг «${session.phase}».`, session };
  }

  const expected = solveLagrangeToEnd(session.energy, session.weights, session.caps);
  if (input.step === "lagrangian") {
    const correct = input.multiplierSign === "minus" && input.constraint === "sum-minus-energy";
    return recordAttempt(
      session,
      input,
      correct,
      correct
        ? "Функция Лагранжа L = U − λ(Σe − E) составлена верно."
        : "Проверьте знак при λ и направление записи ограничения (для максимизации U при Σe = E используем −λ(Σe − E)).",
      correct ? { phase: "derivatives" } : {},
    );
  }

  if (input.step === "derivatives") {
    const expectedNumerators = session.weights.map((w, i) => (session.caps[i]! > 0 ? w : 0));
    const correct =
      input.numerators.length === 3 &&
      input.numerators.every((weight, index) => Math.abs(weight - expectedNumerators[index]!) <= 1e-4) &&
      Math.abs(input.denominatorOffset - 1) <= 1e-4 &&
      Math.abs(input.denominatorPower - 1) <= 1e-4 &&
      Math.abs(input.multiplierCoefficient - 1) <= 1e-4;
    return recordAttempt(
      session,
      input,
      correct,
      correct
        ? "Условия стационарности wᵢ/(1+eᵢ) − λ = 0 записаны корректно."
        : "Проверьте числители для подключённых линий (отключённая линия имеет 0), сдвиг +1, степень 1 и коэффициент 1 при λ.",
      correct ? { phase: "lambda" } : {},
    );
  }

  if (input.step === "lambda") {
    const correct = Number.isFinite(input.value) && Math.abs(input.value - expected.lambda) <= 0.03;
    return recordAttempt(
      session,
      input,
      correct,
      correct
        ? `Множитель λ ≈ ${expected.lambda.toFixed(3)} найден.`
        : "Это значение λ не согласуется с Σ(wᵢ/λ − 1) = E и ограничениями включённых линий.",
      correct ? { phase: "allocation" } : {},
    );
  }

  const allocationResult = checkEnergyAllocation(session.energy, input.value, session.weights, session.caps);
  if (!allocationResult.feasible) {
    return recordAttempt(session, input, false, allocationResult.errors.join(" "));
  }

  const completion = allocationResult.optimal ? "optimal" : "feasible-suboptimal";
  const message = allocationResult.optimal
    ? "Оптимальное распределение энергии принято и передано на линии."
    : "Распределение допустимо, но не оптимально: оно применится к сети и изменит работу объектов в смене.";
  return recordAttempt(session, input, true, message, {
    phase: "complete",
    allocationResult,
    completion,
  });
}
