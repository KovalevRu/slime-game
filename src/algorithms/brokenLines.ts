import { MISSION_CONFIG } from "../domain/mission.ts";
import type { DieselModel } from "../domain/types.ts";

export interface FunctionSample {
  x: number;
  value: number;
}

export interface IntervalCandidate {
  lowerBound: number;
  point: number;
  left: number;
  right: number;
}

export type BrokenLinesStatus = "running" | "converged" | "iteration-limit" | "invalid";

export interface BrokenLinesSession {
  interval: { lower: number; upper: number };
  lipschitzBound: number;
  tolerance: number;
  maxIterations: number;
  samples: FunctionSample[];
  candidates: IntervalCandidate[];
  iteration: number;
  best: FunctionSample | null;
  lowerEstimate: number;
  optimalityGap: number;
  nextPoint: number | null;
  status: BrokenLinesStatus;
  message: string | null;
}

export interface BrokenLinesStepResult {
  accepted: boolean;
  message: string;
  session: BrokenLinesSession;
}

function objective(x: number, model: DieselModel): number {
  return (
    (x - model.costQuadraticCenter) ** 2 +
    model.costLinearCoefficient * x +
    model.costWaveAmplitude * Math.sin(model.costWaveFrequency * x)
  );
}

export function getSafeLipschitzBound(
  lower: number,
  upper: number,
  model: DieselModel = MISSION_CONFIG.diesel,
): number {
  const derivativeWithoutWaveAtLower = 2 * (lower - model.costQuadraticCenter) + model.costLinearCoefficient;
  const derivativeWithoutWaveAtUpper = 2 * (upper - model.costQuadraticCenter) + model.costLinearCoefficient;
  return (
    Math.max(Math.abs(derivativeWithoutWaveAtLower), Math.abs(derivativeWithoutWaveAtUpper)) +
    Math.abs(model.costWaveAmplitude * model.costWaveFrequency)
  );
}

export function getLowerEnvelopeAt(
  samples: readonly FunctionSample[],
  lipschitzBound: number,
  x: number,
): number {
  if (samples.length === 0) return Number.NEGATIVE_INFINITY;
  let best = Number.NEGATIVE_INFINITY;
  for (const sample of samples) {
    const val = sample.value - lipschitzBound * Math.abs(x - sample.x);
    if (val > best) best = val;
  }
  return best;
}

function computeIntervalCandidates(samples: readonly FunctionSample[], lipschitzBound: number): IntervalCandidate[] {
  const sorted = [...samples].sort((a, b) => a.x - b.x);
  const candidates: IntervalCandidate[] = [];

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const leftSample = sorted[index];
    const rightSample = sorted[index + 1];
    if (!leftSample || !rightSample) continue;

    const width = rightSample.x - leftSample.x;
    const lowerBound = (leftSample.value + rightSample.value - lipschitzBound * width) / 2;
    const intersection =
      (leftSample.x + rightSample.x) / 2 -
      (rightSample.value - leftSample.value) / (2 * lipschitzBound);
    const point = Math.min(rightSample.x, Math.max(leftSample.x, intersection));
    candidates.push({ lowerBound, point, left: leftSample.x, right: rightSample.x });
  }

  return candidates;
}

function refresh(session: BrokenLinesSession): BrokenLinesSession {
  const best = session.samples.reduce<FunctionSample | null>(
    (current, sample) => (current === null || sample.value < current.value ? sample : current),
    null,
  );
  const candidates = computeIntervalCandidates(session.samples, session.lipschitzBound);
  const globalLower = candidates.reduce(
    (minimum, candidate) => Math.min(minimum, candidate.lowerBound),
    Number.POSITIVE_INFINITY,
  );
  const lowerEstimate = Number.isFinite(globalLower) ? globalLower : best?.value ?? 0;
  const optimalityGap = best === null ? Number.POSITIVE_INFINITY : Math.max(0, best.value - lowerEstimate);
  const nextCandidate = candidates.reduce<IntervalCandidate | null>(
    (current, candidate) =>
      current === null || candidate.lowerBound < current.lowerBound ? candidate : current,
    null,
  );

  let status = session.status;
  let message = session.message;
  if (status === "running" && optimalityGap <= session.tolerance) {
    status = "converged";
    message = "Разрыв между лучшим значением и нижней оценкой не превышает точность ε.";
  } else if (status === "running" && session.iteration >= session.maxIterations) {
    status = "iteration-limit";
    message = "Достигнут предел шагов до выполнения критерия точности.";
  }

  return {
    ...session,
    candidates,
    best,
    lowerEstimate,
    optimalityGap,
    nextPoint: status === "running" ? nextCandidate?.point ?? null : null,
    status,
    message,
  };
}

export function dieselCost(x: number, model: DieselModel = MISSION_CONFIG.diesel): number {
  return objective(x, model);
}

export function createBrokenLinesSession(
  lower: number,
  upper: number,
  model: DieselModel = MISSION_CONFIG.diesel,
): BrokenLinesSession {
  const minAcceptedL = Math.min(model.minLipschitzBound, getSafeLipschitzBound(lower, upper, model));
  const invalid =
    !Number.isFinite(lower) ||
    !Number.isFinite(upper) ||
    lower > upper ||
    !Number.isFinite(model.lipschitzBound) ||
    model.lipschitzBound <= 0 ||
    model.lipschitzBound + 1e-9 < minAcceptedL ||
    model.searchTolerance <= 0 ||
    model.maxSearchIterations < 1;

  if (invalid) {
    return {
      interval: { lower, upper },
      lipschitzBound: model.lipschitzBound,
      tolerance: model.searchTolerance,
      maxIterations: model.maxSearchIterations,
      samples: [],
      candidates: [],
      iteration: 0,
      best: null,
      lowerEstimate: Number.NEGATIVE_INFINITY,
      optimalityGap: Number.POSITIVE_INFINITY,
      nextPoint: null,
      status: "invalid",
      message: `Для поиска нужны конечные границы, допустимый интервал и L ≥ ${minAcceptedL.toFixed(2)}.`,
    };
  }

  if (Math.abs(upper - lower) <= 1e-12) {
    const sample = { x: lower, value: objective(lower, model) };
    return {
      interval: { lower, upper },
      lipschitzBound: model.lipschitzBound,
      tolerance: model.searchTolerance,
      maxIterations: model.maxSearchIterations,
      samples: [sample],
      candidates: [],
      iteration: 0,
      best: sample,
      lowerEstimate: sample.value,
      optimalityGap: 0,
      nextPoint: null,
      status: "converged",
      message: "Допустимый интервал состоит из одной точки; поиск не требуется.",
    };
  }

  const session: BrokenLinesSession = {
    interval: { lower, upper },
    lipschitzBound: model.lipschitzBound,
    tolerance: model.searchTolerance,
    maxIterations: model.maxSearchIterations,
    samples: [
      { x: lower, value: objective(lower, model) },
      { x: upper, value: objective(upper, model) },
    ],
    candidates: [],
    iteration: 0,
    best: null,
    lowerEstimate: Number.NEGATIVE_INFINITY,
    optimalityGap: Number.POSITIVE_INFINITY,
    nextPoint: null,
    status: "running",
    message: null,
  };

  return refresh(session);
}

export function stepBrokenLines(
  session: BrokenLinesSession,
  selectedPoint: number,
  model: DieselModel = MISSION_CONFIG.diesel,
): BrokenLinesStepResult {
  if (session.status !== "running") {
    return { accepted: false, message: "Поиск уже остановлен.", session };
  }
  if (!Number.isFinite(selectedPoint)) {
    return { accepted: false, message: "Точка должна быть конечным числом.", session };
  }
  if (selectedPoint <= session.interval.lower || selectedPoint >= session.interval.upper) {
    return {
      accepted: false,
      message: `Новая точка x=${selectedPoint} должна находиться строго внутри допустимого интервала (${session.interval.lower.toFixed(3)}; ${session.interval.upper.toFixed(3)}).`,
      session,
    };
  }
  if (session.samples.some((sample) => Math.abs(sample.x - selectedPoint) <= 1e-6)) {
    return { accepted: false, message: "В этой точке функция уже вычислена.", session };
  }

  const next = refresh({
    ...session,
    samples: [...session.samples, { x: selectedPoint, value: objective(selectedPoint, model) }],
    iteration: session.iteration + 1,
    message: null,
  });

  const matchedRecommendation =
    session.nextPoint !== null && Math.abs(selectedPoint - session.nextPoint) <= 0.005;

  return {
    accepted: true,
    message: matchedRecommendation
      ? "Выбрана точка с наименьшей нижней оценкой; ломаная обновлена."
      : "Точка добавлена в ломаную (она отличается от минимума нижней оценки, поэтому сходимость может занять больше шагов).",
    session: next,
  };
}

export function submitBrokenLinesSample(
  session: BrokenLinesSession,
  selectedPoint: number,
  submittedValue: number,
  model: DieselModel = MISSION_CONFIG.diesel,
  arithmeticTolerance = 0.002,
): BrokenLinesStepResult {
  if (!Number.isFinite(submittedValue)) {
    return { accepted: false, message: "Введите конечное значение функции или формулу в выбранной точке.", session };
  }
  if (!Number.isFinite(selectedPoint)) {
    return { accepted: false, message: "Точка x должна быть конечным числом.", session };
  }

  const expectedValue = objective(selectedPoint, model);
  if (Math.abs(submittedValue - expectedValue) > arithmeticTolerance) {
    return {
      accepted: false,
      message: `Введённое значение ${submittedValue.toFixed(4)} не совпадает с C(${selectedPoint.toFixed(4)}). Проверьте квадрат (x−0,7)², слагаемое 0,4x и 0,03·sin(6πx) в радианах.`,
      session,
    };
  }

  return stepBrokenLines(session, selectedPoint, model);
}

export function solveBrokenLinesToEnd(
  lower: number,
  upper: number,
  model: DieselModel = MISSION_CONFIG.diesel,
): BrokenLinesSession {
  let session = createBrokenLinesSession(lower, upper, model);

  while (session.status === "running" && session.nextPoint !== null) {
    const step = stepBrokenLines(session, session.nextPoint, model);
    if (!step.accepted) {
      return { ...session, status: "invalid", message: step.message, nextPoint: null };
    }
    session = step.session;
  }

  return session;
}
