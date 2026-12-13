import { evaluateFormulaInput } from "./formula.ts";

/** Shared interaction and feedback contract for all four algorithm stations. */

export type LearningUserAction<Step extends string = string> =
  | { type: "select-parameter"; parameter: string }
  | { type: "toggle-parameter"; parameter: string }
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
  rule?: string;
  inputSummary?: string;
  checkedCondition?: string;
  consequence?: string;
  revealsAnswer: false;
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
  errorCount: number;
  applied: boolean;
  selectedParameters: string[];
  extraParameters: Array<{ parameter: string; value: string }>;
}

export interface LearningStepEvaluation<Step extends string, Data> {
  accepted: boolean;
  message: string;
  rule?: string;
  inputSummary?: string;
  checkedCondition?: string;
  consequence?: string;
  nextStep?: Step;
  data?: Data;
  feasibleSuboptimal?: boolean;
}

export interface LearningComponentOptions<Step extends string, Data> {
  initialStep: Step;
  initialData: Data;
  initialParameters?: readonly string[];
  hints: Partial<Record<Step, readonly string[]>>;
  evaluate: (step: Step, rawValue: string, data: Data) => LearningStepEvaluation<Step, Data>;
  confirm?: (step: Step, data: Data) => LearningStepEvaluation<Step, Data>;
  resetData: () => Data;
  apply?: (data: Data) => { accepted: boolean; message: string; consequence?: string };
  now?: () => number;
}

export interface LearningActionResult<Step extends string, Data> {
  state: LearningComponentState<Step, Data>;
  feedback: LearningFeedback;
}

function record<Step extends string, Data>(
  state: LearningComponentState<Step, Data>,
  action: LearningUserAction<Step>,
  feedback: LearningFeedback,
  changes: Partial<LearningComponentState<Step, Data>> = {},
  now: () => number = Date.now,
): LearningActionResult<Step, Data> {
  const isError =
    feedback.kind === "empty-input" ||
    feedback.kind === "invalid-input" ||
    feedback.kind === "incorrect-step";
  return {
    state: {
      ...state,
      ...changes,
      errorCount: state.errorCount + (isError ? 1 : 0),
      attempts: [...state.attempts, { action, feedback, at: now() }],
    },
    feedback,
  };
}

export function createLearningComponent<Step extends string, Data>(
  options: LearningComponentOptions<Step, Data>,
): LearningComponentState<Step, Data> {
  return {
    step: options.initialStep,
    data: options.initialData,
    attempts: [],
    hintsUsed: 0,
    errorCount: 0,
    applied: false,
    selectedParameters: [...(options.initialParameters ?? [])],
    extraParameters: [],
  };
}

export function dispatchLearningAction<Step extends string, Data>(
  state: LearningComponentState<Step, Data>,
  action: LearningUserAction<Step>,
  options: LearningComponentOptions<Step, Data>,
): LearningActionResult<Step, Data> {
  const now = options.now ?? Date.now;

  if (action.type === "reset-station") {
    const feedback: LearningFeedback = {
      kind: "reset",
      title: "Метод начат заново",
      message: "Попытки текущего рабочего места очищены; ресурсы и состояние сети не изменены.",
      consequence: "Можно повторно выбрать параметры и пройти шаги с чистого листа.",
      revealsAnswer: false,
    };
    return record(
      state,
      action,
      feedback,
      {
        step: options.initialStep,
        data: options.resetData(),
        attempts: [],
        hintsUsed: 0,
        errorCount: 0,
        applied: false,
        selectedParameters: [...(options.initialParameters ?? [])],
        extraParameters: [],
      },
      now,
    );
  }

  if (action.type === "select-parameter" || action.type === "toggle-parameter") {
    const exists = state.selectedParameters.includes(action.parameter);
    const selectedParameters =
      action.type === "toggle-parameter" && exists
        ? state.selectedParameters.filter((item) => item !== action.parameter)
        : exists
          ? state.selectedParameters
          : [...state.selectedParameters, action.parameter];
    const feedback: LearningFeedback = {
      kind: "accepted",
      title: exists && action.type === "toggle-parameter" ? "Параметр исключён" : "Параметр отмечен",
      message: `Параметр «${action.parameter}» ${exists && action.type === "toggle-parameter" ? "убран из" : "включён в"} набор модели.`,
      revealsAnswer: false,
    };
    return record(state, action, feedback, { selectedParameters }, now);
  }

  if (action.type === "add-extra-parameter") {
    const extraParameters = state.extraParameters.some((item) => item.parameter === action.parameter)
      ? state.extraParameters
      : [...state.extraParameters, { parameter: action.parameter, value: action.value }];
    const feedback: LearningFeedback = {
      kind: "extra-parameter",
      title: "Обнаружен посторонний параметр",
      message: `Параметр «${action.parameter}» (${action.value}) взят из сводки, но не входит в формальную постановку этого метода.`,
      rule: "В модель включаются только переменные и ограничения текущей оптимизационной задачи.",
      inputSummary: `Добавлен параметр: ${action.parameter} = ${action.value}`,
      checkedCondition: "Наличие величины в целевой функции или ограничениях данного этапа",
      consequence: "Посторонний параметр отфильтрован и не портит расчёты и запасы сети.",
      revealsAnswer: false,
    };
    return record(state, action, feedback, { extraParameters }, now);
  }

  if (action.type === "request-hint") {
    const hints = options.hints[state.step] ?? [];
    const index = state.hintsUsed;
    const message =
      hints[Math.min(index, Math.max(0, hints.length - 1))] ??
      "Сверьте выбранные данные из карточки ситуации с правилом текущего шага.";
    const feedback: LearningFeedback = {
      kind: "hint",
      title: "Подсказка (без готового ответа)",
      message,
      revealsAnswer: false,
    };
    return record(state, action, feedback, { hintsUsed: state.hintsUsed + 1 }, now);
  }

  if (action.type === "apply-solution") {
    const result = options.apply?.(state.data) ?? {
      accepted: false,
      message: "Сначала завершите и проверьте шаги метода.",
    };
    const feedback: LearningFeedback = {
      kind: result.accepted ? "applied" : "incorrect-step",
      title: result.accepted ? "Решение передано в сеть" : "Решение ещё не готово",
      message: result.message,
      consequence:
        result.consequence ??
        (result.accepted
          ? "Результат виден на карте и пойдёт в предпросмотр смены; запасы изменятся только после фиксации смены."
          : "Запасы посёлка не изменены."),
      revealsAnswer: false,
    };
    return record(state, action, feedback, result.accepted ? { applied: true } : {}, now);
  }

  if (action.type === "select-pivot") {
    return record(
      state,
      action,
      {
        kind: "accepted",
        title: "Клетка таблицы выбрана",
        message: `Строка ${action.row}, столбец ${action.column} подставлены в форму pivot.`,
        revealsAnswer: false,
      },
      {},
      now,
    );
  }

  if (action.type === "confirm-step") {
    const evaluation = options.confirm?.(state.step, state.data);
    if (!evaluation) {
      return record(
        state,
        action,
        {
          kind: "accepted",
          title: "Шаг подтверждён",
          message: "Проверка шага выполнена.",
          revealsAnswer: false,
        },
        {},
        now,
      );
    }
    const kind: LearningFeedbackKind = evaluation.feasibleSuboptimal
      ? "feasible-suboptimal"
      : evaluation.accepted
        ? "accepted"
        : "incorrect-step";
    const feedback: LearningFeedback = {
      kind,
      title: evaluation.feasibleSuboptimal
        ? "Решение допустимо, но не оптимально"
        : evaluation.accepted
          ? "Шаг выполнен верно"
          : "Шаг требует исправления",
      message: evaluation.message,
      rule: evaluation.rule,
      inputSummary: evaluation.inputSummary,
      checkedCondition: evaluation.checkedCondition,
      consequence: evaluation.consequence,
      revealsAnswer: false,
    };
    return record(
      state,
      action,
      feedback,
      evaluation.accepted
        ? { step: evaluation.nextStep ?? state.step, data: evaluation.data ?? state.data }
        : {},
      now,
    );
  }

  const parsed = evaluateFormulaInput(action.rawValue);
  if (!parsed.ok) {
    const feedback: LearningFeedback = {
      kind: parsed.kind === "empty" ? "empty-input" : "invalid-input",
      title: parsed.kind === "empty" ? "Пустой ввод" : "Некорректное число или формула",
      message: parsed.message,
      rule: "Введите число (например, 0.24) или математическую формулу (например, (0.5-0.7)^2 + 0.4*0.5).",
      inputSummary: action.rawValue.trim() || "пусто",
      checkedCondition: "Синтаксически корректное конечное значение",
      consequence: "Запасы смены не изменены.",
      revealsAnswer: false,
    };
    return record(state, action, feedback, {}, now);
  }

  const evaluation = options.evaluate(action.step, String(parsed.value), state.data);
  const kind: LearningFeedbackKind = evaluation.feasibleSuboptimal
    ? "feasible-suboptimal"
    : evaluation.accepted
      ? "accepted"
      : "incorrect-step";
  const feedback: LearningFeedback = {
    kind,
    title: evaluation.feasibleSuboptimal
      ? "Решение допустимо, но не оптимально"
      : evaluation.accepted
        ? "Шаг выполнен верно"
        : "Шаг требует исправления",
    message: evaluation.message,
    rule: evaluation.rule,
    inputSummary: evaluation.inputSummary,
    checkedCondition: evaluation.checkedCondition,
    consequence: evaluation.consequence,
    revealsAnswer: false,
  };
  return record(
    state,
    action,
    feedback,
    evaluation.accepted
      ? { step: evaluation.nextStep ?? state.step, data: evaluation.data ?? state.data }
      : {},
    now,
  );
}
