/** Shared interaction and feedback contract for all four algorithm stations. */

export type LearningUserAction<Step extends string = string> =
  | { type: "select-parameter"; parameter: string }
  | { type: "submit-value"; step: Step; rawValue: string }
  | { type: "select-pivot"; row: number; column: number }
  | { type: "confirm-step"; step: Step }
  | { type: "apply-solution" }
  | { type: "request-hint" }
  | { type: "add-extra-parameter"; parameter: string; value: string }
  | { type: "reset-station" };

export type LearningFeedbackKind =
  | "accepted"
  | "empty-input"
  | "invalid-input"
  | "incorrect-step"
  | "feasible-suboptimal"
  | "extra-parameter"
  | "hint"
  | "applied"
  | "reset";

export interface LearningFeedback {
  kind: LearningFeedbackKind;
  title: string;
  message: string;
  expected?: string;
  consequence?: string;
  revealsAnswer: boolean;
}

export interface LearningAttempt<Step extends string> {
  action: LearningUserAction<Step>;
  feedback: LearningFeedback;
  at: number;
}

export interface LearningComponentState<Step extends string, Data> {
  step: Step;
  data: Data;
  attempts: LearningAttempt<Step>[];
  hintsUsed: number;
  applied: boolean;
  selectedParameters: string[];
}

export interface LearningStepEvaluation<Step extends string, Data> {
  accepted: boolean;
  message: string;
  expected?: string;
  consequence?: string;
  nextStep?: Step;
  data?: Data;
  /** A feasible result may be applied even when it is not optimal. */
  feasibleSuboptimal?: boolean;
}

export interface LearningComponentOptions<Step extends string, Data> {
  initialStep: Step;
  initialData: Data;
  hints: Partial<Record<Step, readonly string[]>>;
  evaluate: (step: Step, rawValue: string, data: Data) => LearningStepEvaluation<Step, Data>;
  confirm?: (step: Step, data: Data) => LearningStepEvaluation<Step, Data>;
  resetData: () => Data;
  apply?: (data: Data) => { accepted: boolean; message: string };
  now?: () => number;
}

export interface LearningActionResult<Step extends string, Data> {
  state: LearningComponentState<Step, Data>;
  feedback: LearningFeedback;
}

function parseInput(rawValue: string): { value: number | null; feedback: LearningFeedback | null } {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { value: null, feedback: { kind: "empty-input", title: "Поле пустое", message: "Введите значение, прежде чем проверять шаг.", expected: "Число или формула, предусмотренная текущим полем.", revealsAnswer: false } };
  }
  const value = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(value)) {
    return { value: null, feedback: { kind: "invalid-input", title: "Не удалось прочитать значение", message: "Используйте конечное число. Произвольные выражения и текст здесь не вычисляются.", expected: "Например: 0.5 или -2.", revealsAnswer: false } };
  }
  return { value, feedback: null };
}

function record<Step extends string, Data>(
  state: LearningComponentState<Step, Data>,
  action: LearningUserAction<Step>,
  feedback: LearningFeedback,
  changes: Partial<LearningComponentState<Step, Data>> = {},
  now: () => number = Date.now,
): LearningActionResult<Step, Data> {
  return {
    state: { ...state, ...changes, attempts: [...state.attempts, { action, feedback, at: now() }] },
    feedback,
  };
}

export function createLearningComponent<Step extends string, Data>(
  options: LearningComponentOptions<Step, Data>,
): LearningComponentState<Step, Data> {
  return { step: options.initialStep, data: options.initialData, attempts: [], hintsUsed: 0, applied: false, selectedParameters: [] };
}

/** Processes one UI action. Invalid attempts are logged but never mutate domain/colony state. */
export function dispatchLearningAction<Step extends string, Data>(
  state: LearningComponentState<Step, Data>,
  action: LearningUserAction<Step>,
  options: LearningComponentOptions<Step, Data>,
): LearningActionResult<Step, Data> {
  const now = options.now ?? Date.now;

  if (action.type === "reset-station") {
    const feedback: LearningFeedback = { kind: "reset", title: "Станция перезапущена", message: "Попытки этой станции очищены; состояние миссии остаётся у вызывающего игрового цикла.", revealsAnswer: false };
    return record(state, action, feedback, { step: options.initialStep, data: options.resetData(), attempts: [], hintsUsed: 0, applied: false, selectedParameters: [] }, now);
  }

  if (action.type === "select-parameter") {
    const selectedParameters = state.selectedParameters.includes(action.parameter)
      ? state.selectedParameters
      : [...state.selectedParameters, action.parameter];
    const feedback: LearningFeedback = { kind: "accepted", title: "Параметр выбран", message: `«${action.parameter}» добавлен к данным, которые вы рассматриваете.`, revealsAnswer: false };
    return record(state, action, feedback, { selectedParameters }, now);
  }

  if (action.type === "add-extra-parameter") {
    const feedback: LearningFeedback = {
      kind: "extra-parameter", title: "Параметр добавлен явно",
      message: `«${action.parameter}» = «${action.value}» учтён как дополнительный кандидат. Проверьте, входит ли он в формальную модель текущего шага.`,
      expected: "Для каждой переменной модели должна быть задана роль в целевой функции или ограничении.",
      consequence: "Пока параметр не принят проверкой шага, вычисления и ресурсы колонии не меняются.", revealsAnswer: false,
    };
    return record(state, action, feedback, { selectedParameters: [...new Set([...state.selectedParameters, action.parameter])] }, now);
  }

  if (action.type === "request-hint") {
    const hints = options.hints[state.step] ?? [];
    const index = state.hintsUsed;
    const message = hints[Math.min(index, Math.max(0, hints.length - 1))] ?? "Сопоставьте выбранные величины с определением текущего шага.";
    const feedback: LearningFeedback = { kind: "hint", title: "Подсказка", message, revealsAnswer: false };
    return record(state, action, feedback, { hintsUsed: state.hintsUsed + 1 }, now);
  }

  if (action.type === "apply-solution") {
    const result = options.apply?.(state.data) ?? { accepted: false, message: "Сначала завершите и проверьте шаги станции." };
    const feedback: LearningFeedback = { kind: result.accepted ? "applied" : "incorrect-step", title: result.accepted ? "Решение принято" : "Решение пока нельзя применить", message: result.message, consequence: result.accepted ? "Игровое состояние обновляется только после явного подтверждения игрового цикла." : undefined, revealsAnswer: false };
    return record(state, action, feedback, result.accepted ? { applied: true } : {}, now);
  }

  if (action.type === "select-pivot") {
    return record(state, action, { kind: "accepted", title: "Pivot выбран", message: `Выбраны строка ${action.row} и столбец ${action.column}; правило выбора проверяется при подтверждении шага.`, revealsAnswer: false }, {}, now);
  }

  if (action.type === "confirm-step") {
    if (action.step !== state.step) {
      return record(state, action, { kind: "incorrect-step", title: "Сейчас другой шаг", message: `Текущий шаг станции: ${state.step}.`, expected: `Подтвердите шаг «${state.step}».`, revealsAnswer: false }, {}, now);
    }
    const evaluation = options.confirm?.(state.step, state.data);
    const feedback: LearningFeedback = {
      kind: evaluation?.feasibleSuboptimal ? "feasible-suboptimal" : evaluation?.accepted === false ? "incorrect-step" : "accepted",
      title: evaluation?.feasibleSuboptimal ? "Шаг допустим, но не оптимален" : evaluation?.accepted === false ? "Шаг требует исправления" : "Шаг подтверждён",
      message: evaluation?.message ?? "Проверка шага выполнена.",
      expected: evaluation?.expected,
      consequence: evaluation?.consequence,
      revealsAnswer: false,
    };
    return record(state, action, feedback, evaluation?.accepted ? { step: evaluation.nextStep ?? state.step, data: evaluation.data ?? state.data } : {}, now);
  }

  const parsed = parseInput(action.rawValue);
  if (parsed.feedback) return record(state, action, parsed.feedback, {}, now);
  const evaluation = options.evaluate(action.step, String(parsed.value), state.data);
  const kind: LearningFeedbackKind = evaluation.feasibleSuboptimal ? "feasible-suboptimal" : evaluation.accepted ? "accepted" : "incorrect-step";
  const feedback: LearningFeedback = {
    kind,
    title: evaluation.feasibleSuboptimal ? "Решение допустимо, но не оптимально" : evaluation.accepted ? "Шаг верен" : "Шаг требует исправления",
    message: evaluation.message,
    expected: evaluation.expected,
    consequence: evaluation.consequence,
    revealsAnswer: false,
  };
  return record(state, action, feedback, evaluation.accepted ? { step: evaluation.nextStep ?? state.step, data: evaluation.data ?? state.data } : {}, now);
}
