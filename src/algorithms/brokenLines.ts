import { MISSION_CONFIG } from "../domain/mission.ts";
import type { ReactorModel } from "../domain/types.ts";

export interface FunctionSample {
  x: number;
  value: number;
}

export type BrokenLinesStatus = "running" | "converged" | "iteration-limit" | "invalid";

export interface BrokenLinesSession {
  interval: { lower: number; upper: number };
  lipschitzBound: number;
  tolerance: number;
  maxIterations: number;
  samples: FunctionSample[];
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

function objective(x: number, model: ReactorModel): number {
  return (
    (x - model.costQuadraticCenter) ** 2 +
    model.costLinearCoefficient * x +
    model.costWaveAmplitude * Math.sin(model.costWaveFrequency * x)
  );
}

export function getSafeLipschitzBound(
  lower: number,
  upper: number,
  model: ReactorModel = MISSION_CONFIG.reactor,
): number {
  const derivativeWithoutWaveAtLower = 2 * (lower - model.costQuadraticCenter) + model.costLinearCoefficient;
  const derivativeWithoutWaveAtUpper = 2 * (upper - model.costQuadraticCenter) + model.costLinearCoefficient;
  return (
    Math.max(Math.abs(derivativeWithoutWaveAtLower), Math.abs(derivativeWithoutWaveAtUpper)) +
    Math.abs(model.costWaveAmplitude * model.costWaveFrequency)
  );
}

interface IntervalCandidate {
  lowerBound: number;
  point: number;
  left: number;
  right: number;
}

function intervalCandidates(samples: readonly FunctionSample[], lipschitzBound: number): IntervalCandidate[] {
  const sorted = [...samples].sort((a, b) => a.x - b.x);
  const candidates: IntervalCandidate[] = [];

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const leftSample = sorted[index];
    const rightSample = sorted[index + 1];
    if (!leftSample || !rightSample) continue;

    const width = rightSample.x - leftSample.x;
    const lowerBound =
      (leftSample.value + rightSample.value - lipschitzBound * width) / 2;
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
  const candidates = intervalCandidates(session.samples, session.lipschitzBound);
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
    message = "Разрыв между лучшим значением и нижней оценкой не превышает точность.";
  } else if (status === "running" && session.iteration >= session.maxIterations) {
    status = "iteration-limit";
    message = "Достигнут предел вычислений до выполнения критерия точности.";
  }

  return {
    ...session,
    best,
    lowerEstimate,
    optimalityGap,
    nextPoint: status === "running" ? nextCandidate?.point ?? null : null,
    status,
    message,
  };
}

export function reactorCost(x: number, model: ReactorModel = MISSION_CONFIG.reactor): number {
  return objective(x, model);
}

export function createBrokenLinesSession(
  lower: number,
  upper: number,
  model: ReactorModel = MISSION_CONFIG.reactor,
): BrokenLinesSession {
  const invalid =
    !Number.isFinite(lower) ||
    !Number.isFinite(upper) ||
    lower > upper ||
    !Number.isFinite(model.lipschitzBound) ||
    model.lipschitzBound <= 0 ||
    model.lipschitzBound + 1e-12 < getSafeLipschitzBound(lower, upper, model) ||
    model.searchTolerance <= 0 ||
    model.maxSearchIterations < 1;

  if (invalid) {
    return {
      interval: { lower, upper },
      lipschitzBound: model.lipschitzBound,
      tolerance: model.searchTolerance,
      maxIterations: model.maxSearchIterations,
      samples: [],
      iteration: 0,
      best: null,
      lowerEstimate: Number.NEGATIVE_INFINITY,
      optimalityGap: Number.POSITIVE_INFINITY,
      nextPoint: null,
      status: "invalid",
      message: "Для поиска нужны конечные границы, допустимый интервал и L не меньше безопасной оценки Липшица.",
    };
  }

  if (lower === upper) {
    const sample = { x: lower, value: objective(lower, model) };
    return {
      interval: { lower, upper },
      lipschitzBound: model.lipschitzBound,
      tolerance: model.searchTolerance,
      maxIterations: model.maxSearchIterations,
      samples: [sample],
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

/** Adds one student-selected function sample to the current global-search session. */
export function stepBrokenLines(
  session: BrokenLinesSession,
  selectedPoint: number,
  model: ReactorModel = MISSION_CONFIG.reactor,
): BrokenLinesStepResult {
  if (session.status !== "running") {
    return { accepted: false, message: "Поиск уже остановлен.", session };
  }
  if (!Number.isFinite(selectedPoint)) {
    return { accepted: false, message: "Точка должна быть конечным числом.", session };
  }
  if (
    selectedPoint <= session.interval.lower ||
    selectedPoint >= session.interval.upper
  ) {
    return { accepted: false, message: "Новая точка должна находиться внутри допустимого интервала.", session };
  }
  if (session.samples.some((sample) => Math.abs(sample.x - selectedPoint) <= 1e-12)) {
    return { accepted: false, message: "В этой точке функция уже вычислена.", session };
  }

  const next = refresh({
    ...session,
    samples: [...session.samples, { x: selectedPoint, value: objective(selectedPoint, model) }],
    iteration: session.iteration + 1,
    message: null,
  });

  return {
    accepted: true,
    message:
      session.nextPoint !== null && Math.abs(selectedPoint - session.nextPoint) <= 1e-8
        ? "Выбрана точка с наименьшей нижней оценкой."
        : "Точка добавлена; сравните её с кандидатом из отрезка с наименьшей нижней оценкой.",
    session: next,
  };
}

/** Learning-mode entry point: checks the student's function evaluation before adding the sample. */
export function submitBrokenLinesSample(
  session: BrokenLinesSession,
  selectedPoint: number,
  submittedValue: number,
  model: ReactorModel = MISSION_CONFIG.reactor,
): BrokenLinesStepResult {
  if (!Number.isFinite(submittedValue)) {
    return { accepted: false, message: "Введите конечное значение функции в выбранной точке.", session };
  }

  const expectedValue = objective(selectedPoint, model);
  const arithmeticTolerance = Math.max(1e-8, session.tolerance * 1e-4);
  if (Math.abs(submittedValue - expectedValue) > arithmeticTolerance) {
    return {
      accepted: false,
      message: `Значение не совпадает с C(x) при x=${selectedPoint}. Проверьте квадратный член, линейный член и синусоидальную добавку.`,
      session,
    };
  }

  return stepBrokenLines(session, selectedPoint, model);
}

export function solveBrokenLinesToEnd(
  lower: number,
  upper: number,
  model: ReactorModel = MISSION_CONFIG.reactor,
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
