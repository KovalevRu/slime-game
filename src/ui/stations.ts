import {
  createBrokenLinesSession, reactorCost, solveBrokenLinesToEnd, submitBrokenLinesSample,
  getSafeLipschitzBound,
  createLagrangeSession, solveLagrangeToEnd, stepLagrange,
  createSimplexSession, createProductionSimplexProblem, getSimplexSolution, stepSimplex,
  solveColonyDpToEnd, createColonyDpLearningSession, getCurrentDpPrompt, stepDynamicProgramming,
  type BrokenLinesSession, type LagrangeSession, type SimplexSession, type DpLearningSession, type DpResult,
} from "../algorithms/index.ts";
import { createLearningComponent, dispatchLearningAction, type LearningComponentOptions, type LearningComponentState, type LearningStepEvaluation } from "../learning/component.ts";
import { MISSION_CONFIG, createInitialState } from "../domain/mission.ts";
import { getReactorInterval } from "../domain/model.ts";
import { getMissionStatus } from "../domain/model.ts";
import { applyTurn, previewTransition } from "../domain/transition.ts";
import type { BuildingId, ColonyState, CycleActions, EnergyAllocation, ProductionPlan, TurnResult } from "../domain/types.ts";

export type StationId = "reactor" | "energy" | "production" | "development";

export interface StationState {
  active: StationId;
  reactor: BrokenLinesSession;
  energy: LagrangeSession;
  production: SimplexSession;
  productionEnergy: EnergyAllocation;
  development: DpLearningSession<ColonyState>;
  dpResult: DpResult<ColonyState, BuildingId | null>;
  colony: ColonyState;
  productionPlan: ProductionPlan | null;
  constructionChoice: BuildingId | null;
  turnPreview: TurnResult | null;
  lastResult: TurnResult | null;
  learning: Record<StationId, LearningComponentState<StationId, null>>;
  feedback: string;
  hintVisible: boolean;
  extraParameter: string | null;
}

const initialState = createInitialState();
const stationIds: StationId[] = ["reactor", "energy", "production", "development"];
const stationHints: Partial<Record<StationId, readonly string[]>> = {
  reactor: ["Ищите интервал с наименьшей нижней оценкой.", "Проверьте формулу по слагаемым; синус использует радианы."],
  energy: ["Начните с ограничения Σe=E и условий стационарности.", "Проверьте неотрицательность долей и их сумму E."],
  production: ["Для максимизации выберите наиболее отрицательный коэффициент индексной строки.", "Ratio test выполняется только по положительным элементам разрешающего столбца."],
  development: ["Сравните немедленные очки и значение следующего состояния.", "Недостижимое финальное состояние исключается из максимума."],
};

function learnerOptions(station: StationId, evaluation?: LearningStepEvaluation<StationId, null>): LearningComponentOptions<StationId, null> {
  return {
    initialStep: station,
    initialData: null,
    hints: stationHints,
    evaluate: () => evaluation ?? { accepted: false, message: "Текущий шаг ещё не проверен алгоритмом." },
    confirm: () => evaluation ?? { accepted: false, message: "Текущий шаг ещё не проверен алгоритмом." },
    resetData: () => null,
  };
}

function trackLearning(
  state: StationState,
  station: StationId,
  action: Parameters<typeof dispatchLearningAction<StationId, null>>[1],
  evaluation?: LearningStepEvaluation<StationId, null>,
): StationState {
  const result = dispatchLearningAction(state.learning[station], action, learnerOptions(station, evaluation));
  return { ...state, learning: { ...state.learning, [station]: result.state } };
}

export function createStationState(colony: ColonyState = initialState, lastResult: TurnResult | null = null): StationState {
  const interval = getReactorInterval(colony);
  const seededReactor = interval.feasible ? solveBrokenLinesToEnd(interval.minimum, interval.maximum) : null;
  const energy = MISSION_CONFIG.reactor.baseEnergy + MISSION_CONFIG.reactor.energyPerReactorUnit * (seededReactor?.best?.x ?? interval.minimum);
  const allocation = solveLagrangeToEnd(energy).allocation;
  const dpResult = solveColonyDpToEnd(colony);
  return {
    active: "reactor",
    reactor: createBrokenLinesSession(interval.minimum, interval.maximum),
    energy: createLagrangeSession(energy),
    production: createSimplexSession(createProductionSimplexProblem(colony, allocation)),
    productionEnergy: { ...allocation },
    development: createColonyDpLearningSession(dpResult),
    dpResult,
    colony,
    productionPlan: null,
    constructionChoice: dpResult.policy[0]?.action ?? null,
    turnPreview: null,
    lastResult,
    learning: Object.fromEntries(stationIds.map((id) => [id, createLearningComponent(learnerOptions(id))])) as Record<StationId, LearningComponentState<StationId, null>>,
    feedback: `Цикл ${colony.completedCycles + 1}: выполните четыре станции и проверьте предпросмотр.`,
    hintVisible: false,
    extraParameter: null,
  };
}

export function stationFeedback(state: StationState, message: string, updates: Partial<StationState> = {}): StationState {
  return { ...state, ...updates, turnPreview: null, feedback: message, hintVisible: false };
}

export function resetStation(state: StationState): StationState {
  const tracked = trackLearning(state, state.active, { type: "reset-station" });
  const interval = getReactorInterval(state.colony);
  const seeded = interval.feasible ? solveBrokenLinesToEnd(interval.minimum, interval.maximum) : null;
  const energy = MISSION_CONFIG.reactor.baseEnergy + MISSION_CONFIG.reactor.energyPerReactorUnit * (seeded?.best?.x ?? interval.minimum);
  const reactorEnergy = state.reactor.status === "converged" && state.reactor.best
    ? MISSION_CONFIG.reactor.baseEnergy + MISSION_CONFIG.reactor.energyPerReactorUnit * state.reactor.best.x
    : energy;
  const resetLearner = (id: StationId) => createLearningComponent(learnerOptions(id));
  if (state.active === "reactor") {
    const allocation = solveLagrangeToEnd(energy).allocation;
    return stationFeedback(tracked, "Станция реактора перезапущена; зависимые станции ожидают нового режима.", {
      reactor: createBrokenLinesSession(interval.minimum, interval.maximum),
      energy: createLagrangeSession(energy),
      productionEnergy: allocation,
      production: createSimplexSession(createProductionSimplexProblem(state.colony, allocation)),
      productionPlan: null,
      learning: { ...tracked.learning, energy: resetLearner("energy"), production: resetLearner("production") },
    });
  }
  if (state.active === "energy") {
    const allocation = solveLagrangeToEnd(reactorEnergy).allocation;
    return stationFeedback(tracked, "Распределение перезапущено; симплекс-модель будет собрана заново после его решения.", {
      energy: createLagrangeSession(reactorEnergy),
      productionEnergy: allocation,
      production: createSimplexSession(createProductionSimplexProblem(state.colony, allocation)),
      productionPlan: null,
      learning: { ...tracked.learning, production: resetLearner("production") },
    });
  }
  if (state.active === "production") return stationFeedback(tracked, "Станция производства перезапущена.", { productionPlan: null, production: createSimplexSession(createProductionSimplexProblem(state.colony, state.productionEnergy)) });
  return stationFeedback(tracked, "Таблица Беллмана начата заново.", { development: createColonyDpLearningSession(state.dpResult), constructionChoice: state.dpResult.policy[0]?.action ?? null });
}

function safe(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}

function field(label: string, name: string, value = "", step = "any", _required = true): string {
  return `<label class="input-field"><span>${label}</span><input name="${name}" type="text" inputmode="decimal" step="${step}" value="${value}" /></label>`;
}

function actionButton(label: string, action: string, secondary = false): string {
  return `<button type="button" class="${secondary ? "secondary-button" : "primary-button"}" data-station-action="${action}">${label}</button>`;
}

function gameButton(label: string, action: string, secondary = false): string {
  return `<button type="button" class="${secondary ? "secondary-button" : "primary-button"}" data-game-action="${action}">${label}</button>`;
}

function reactorPanel(state: StationState): string {
  const session = state.reactor;
  const samples = session.samples.map((sample) => `<li>x=${sample.x.toFixed(4)} · C(x)=${sample.value.toFixed(5)}</li>`).join("");
  const complete = session.status === "converged";
  const graphValues = Array.from({ length: 41 }, (_, index) => {
    const x = session.interval.lower + (session.interval.upper - session.interval.lower) * index / 40;
    const lower = Math.max(...session.samples.map((sample) => sample.value - session.lipschitzBound * Math.abs(x - sample.x)));
    return { x, cost: reactorCost(x), lower };
  });
  const valueRange = graphValues.flatMap((point) => [point.cost, point.lower]);
  const minGraphValue = Math.min(...valueRange);
  const graphHeight = Math.max(0.01, Math.max(...valueRange) - minGraphValue);
  const graphX = (x: number) => 35 + (x - session.interval.lower) / Math.max(0.001, session.interval.upper - session.interval.lower) * 575;
  const graphY = (value: number) => 155 - (value - minGraphValue) / graphHeight * 120;
  const graphGrid = Array.from({ length: 5 }, (_, index) => {
    const x = 35 + index * 143.75;
    const y = 25 + index * 32.5;
    return `<path d="M${x} 25V155 M35 ${y}H610" stroke="#263941" stroke-width="1"/>`;
  }).join("");
  const curvePath = graphValues.map((point, index) => `${index === 0 ? "M" : "L"}${graphX(point.x).toFixed(1)},${graphY(point.cost).toFixed(1)}`).join(" ");
  const lowerPath = graphValues.map((point, index) => `${index === 0 ? "M" : "L"}${graphX(point.x).toFixed(1)},${graphY(point.lower).toFixed(1)}`).join(" ");
  return `<div class="station-workspace">
    <div class="lesson-context"><strong>Модель реактора</strong><p>Минимизируйте C(x)=(x−0.7)²+0.4x+0.03 sin(6πx). Допустимый интервал [${session.interval.lower.toFixed(3)}, ${session.interval.upper.toFixed(3)}], L=${session.lipschitzBound}, ε=${session.tolerance}. Вода не входит в эту функцию — можете явно добавить её как лишний параметр.</p></div>
    <details class="parameter-editor"><summary>Задать интервал поиска, L и точность</summary><form data-station-form="reactor-parameters" class="station-form">${field("Левая граница допустимого интервала", "lower")}${field("Правая граница допустимого интервала", "upper")}${field("Оценка Липшица L", "lipschitz")}${field("Точность ε", "tolerance")}<button class="primary-button" type="submit">Проверить параметры</button></form></details>
    <div class="algorithm-status"><span>Итерация ${session.iteration} · разрыв ${Number.isFinite(session.optimalityGap) ? session.optimalityGap.toFixed(5) : "—"}</span><strong>${complete ? `Оптимум x=${session.best?.x.toFixed(5)}` : session.status === "invalid" ? "Ошибка модели" : "Поиск продолжается"}</strong></div>
    <svg class="lesson-plot" viewBox="0 0 640 190" role="img" aria-label="График функции затрат и нижней оценочной ломаной">${graphGrid}<path d="M35 155H610M35 25V155" stroke="#43565c" fill="none"/><path d="${curvePath}" fill="none" stroke="#a4e3c9" stroke-width="2"/><path d="${lowerPath}" fill="none" stroke="#e1bd73" stroke-width="1.5" stroke-dasharray="5 4"/>${session.samples.map((sample) => `<circle cx="${graphX(sample.x)}" cy="${graphY(sample.value)}" r="4" fill="#ffd27b"/>`).join("")}<text x="38" y="18" fill="#9aadb0" font-size="11">C(x)</text><text x="600" y="177" fill="#9aadb0" font-size="11">x</text><text x="405" y="18" fill="#d4b86e" font-size="9">нижняя оценка ℓ(x)</text></svg>
    <div class="lesson-data"><div><span>Точки функции</span><ul>${samples || "<li>Ожидание первой оценки</li>"}</ul></div><div><span>Следующая рекомендация</span><strong>${session.nextPoint === null ? "критерий остановки выполнен" : `x ≈ ${session.nextPoint.toFixed(5)}`}</strong><small>Выберите эту или другую внутреннюю точку. Затем самостоятельно введите C(x).</small></div></div>
    ${complete ? `<div class="success-note">Режим реактора: x=${session.best?.x.toFixed(5)}. Добываемая энергия: ${(MISSION_CONFIG.reactor.baseEnergy + 8 * (session.best?.x ?? 0)).toFixed(4)}.</div>` : `<form data-station-form="reactor" class="station-form">${field("Выбранная точка x", "x", session.nextPoint?.toFixed(5) ?? "", "0.00001")}${field("Ваш расчёт C(x)", "value", "", "0.00001")}<button class="primary-button" type="submit">Проверить и добавить точку</button></form>`}
    ${commonControls(state)}
  </div>`;
}

function energyPanel(state: StationState): string {
  const session = state.energy;
  let stepFields = "";
  let instruction = "";
  if (session.phase === "lagrangian") {
    instruction = "Выберите знак множителя и направление ограничения Σe=E.";
    stepFields = `<label class="input-field"><span>Знак при λ</span><select name="sign"><option value="">Выберите знак</option><option value="minus">− λ(Σe − E)</option><option value="plus">+ λ(Σe − E)</option></select></label><label class="input-field"><span>Запись ограничения</span><select name="constraint"><option value="">Выберите ограничение</option><option value="sum-minus-energy">Σe − E = 0</option><option value="energy-minus-sum">E − Σe = 0</option></select></label>`;
  } else if (session.phase === "derivatives") {
    instruction = "Запишите числители, сдвиг и степень знаменателя производной, затем коэффициент при λ.";
    stepFields = `${field("Числители (ферма, завод, жильё)", "numerators", "", "0.1")}${field("Сдвиг в знаменателе", "offset", "", "0.1")}${field("Степень знаменателя", "power", "", "0.1")}${field("Коэффициент при λ", "coefficient", "", "0.1")}`;
  } else if (session.phase === "lambda") {
    instruction = "Введите множитель, который удовлетворяет условиям стационарности и сумме энергии.";
    stepFields = field("Множитель λ", "lambda", "", "0.0001");
  } else if (session.phase === "allocation") {
    instruction = "Введите энергию для фермы, завода и жилого модуля. Допустимое распределение принимается даже если оно не оптимально.";
    stepFields = `${field("Ферма e_f", "farm", "", "0.0001")}${field("Завод e_m", "factory", "", "0.0001")}${field("Жилой модуль e_h", "habitat", "", "0.0001")}`;
  }
  return `<div class="station-workspace"><div class="lesson-context"><strong>Распределение энергии по Лагранжу</strong><p>Полезность: 5 ln(1+e_f)+4 ln(1+e_m)+3 ln(1+e_h), при Σe=E и eᵢ≥0. Общая энергия E=${session.energy.toFixed(4)}. Запас воды можно добавить как лишний параметр, но он не входит в целевую функцию.</p></div>
    <div class="algorithm-status"><span>Учебный шаг ${session.phase} · попыток ${session.attempts}</span><strong>${session.completion === "optimal" ? "Оптимальное распределение" : session.completion === "feasible-suboptimal" ? "Допустимое неоптимальное распределение" : "Решение не применено"}</strong></div>
    ${session.phase === "complete" ? `<div class="success-note">Распределение принято. Значения для фермы и завода переданы в ограничения симплекс-модели.</div>` : `<form data-station-form="energy" class="station-form"><p class="form-instruction">${instruction}</p>${stepFields}<button class="primary-button" type="submit">Проверить шаг</button></form>`}
    ${commonControls(state)}</div>`;
}

function simplexPanel(state: StationState): string {
  const session = state.production;
  const rhsIndex = (session.tableau[0]?.length ?? 1) - 1;
  const table = session.tableau.length ? `<div class="table-scroll"><table class="simplex-table"><thead><tr><th>Базис</th>${session.variableNames.map((name) => `<th>${name}</th>`).join("")}<th>b</th></tr></thead><tbody>${session.tableau.map((row, rowIndex) => `<tr><th>${session.variableNames[session.basis[rowIndex] ?? -1] ?? (rowIndex === session.tableau.length - 1 ? "Z" : `Строка ${rowIndex + 1}`)}</th>${row.map((value, colIndex) => `<td class="${rowIndex === session.tableau.length - 1 && colIndex < rhsIndex && value < -session.tolerance ? "negative-cell" : ""}">${value.toFixed(3)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "";
  const solution = getSimplexSolution(session);
  return `<div class="station-workspace"><div class="lesson-context"><strong>Производственный план</strong><p>Максимизируйте 5f+4k при ограничениях по воде, руде и мощностям. Таблица использует распределение с предыдущей станции: e_f=${state.productionEnergy.farm.toFixed(3)}, e_m=${state.productionEnergy.factory.toFixed(3)}. Когда вы закончите распределение, таблица пересоберётся с вашими значениями.</p></div>
    <div class="algorithm-status"><span>Pivot-шагов: ${session.iteration}</span><strong>${session.status === "optimal" ? `Оптимум Z=${solution?.objectiveValue.toFixed(3)}` : session.status === "ready" ? "Найдите разрешающий pivot" : session.message ?? session.status}</strong></div>
    ${table}
    ${session.status === "ready" ? `<form data-station-form="production" class="station-form">${field("Разрешающий столбец (индекс с нуля)", "column")}${field("Разрешающая строка (индекс с нуля)", "row")}${field("Значение разрешающего элемента", "pivot")}<button class="primary-button" type="submit">Проверить и выполнить pivot</button></form>` : session.status === "optimal" && solution ? `<div class="success-note">Оптимум таблицы: f=${solution.originalVariables[0]?.toFixed(3)}, k=${solution.originalVariables[1]?.toFixed(3)}, Z=${solution.objectiveValue.toFixed(3)}.</div><form data-station-form="production-plan" class="station-form"><p class="form-instruction">Подтвердите оптимальный выпуск или введите любой допустимый план, чтобы сравнить его последствия.</p>${field("План еды f", "food", state.productionPlan?.food.toFixed(4) ?? solution.originalVariables[0]?.toFixed(4) ?? "")}${field("План комплектов k", "kits", state.productionPlan?.kits.toFixed(4) ?? solution.originalVariables[1]?.toFixed(4) ?? "")}<button class="primary-button" type="submit">Проверить производственный план</button></form>${state.productionPlan ? `<div class="feedback-note">Текущий план f=${state.productionPlan.food.toFixed(3)}, k=${state.productionPlan.kits.toFixed(3)} будет использован при предпросмотре цикла.</div>` : ""}` : `<p class="feedback-error">${session.message ?? "Таблица недоступна."}</p>`}
    ${commonControls(state)}</div>`;
}

function stateSummary(state: ColonyState): string {
  return `цикл ${state.completedCycles}; F=${state.resources.food.toFixed(2)}, W=${state.resources.water.toFixed(2)}, O=${state.resources.ore.toFixed(2)}, K=${state.resources.kits.toFixed(2)}, Q=${state.stability}; очки=${state.developmentPoints}`;
}

const buildingNames: Record<BuildingId, string> = { greenhouse: "Теплица", waterPurifier: "Водоочиститель", drill: "Буровая", workshop: "Мастерская" };

function developmentPanel(state: StationState): string {
  const prompt = getCurrentDpPrompt(state.development);
  const row = state.development.rows[state.development.rowIndex];
  const expectedValue = row?.expectedValue;
  const options = prompt?.candidateActionKeys.length
    ? prompt.candidateActionKeys.map((key) => `<option value="${key}">${key === "wait" ? "Подождать" : buildingNames[key as BuildingId] ?? key}</option>`).join("")
    : `<option value="wait">Терминальное состояние</option>`;
  const valueLabel = expectedValue === null ? "Значение Vₜ(S) (оставьте пустым для недостижимого финала)" : "Значение Vₜ(S)";
  return `<div class="station-workspace"><div class="lesson-context"><strong>Развитие колонии · конечный горизонт</strong><p>Заполните таблицу Беллмана: Vₜ(S)=maxₐ[r(S,a)+Vₜ₊₁(T(S,a))]. Прогнозные переходы используют модели реактора, Лагранжа и симплекс-метода. Текущее состояние: ${stateSummary(state.colony)}.</p></div>
    <div class="algorithm-status"><span>${prompt ? `Строка ${prompt.rowNumber} из ${prompt.totalRows} · стадия ${prompt.stage}` : "Все строки проверены"}</span><strong>${state.development.complete ? `Оптимум миссии: ${state.dpResult.initialValue ?? "нет допустимого плана"} очков` : "Введите значение и действие Беллмана"}</strong></div>
    ${prompt && row ? `<div class="lesson-data"><div><span>Текущее состояние</span><strong>${stateSummary(prompt.state)}</strong></div><div><span>Кандидатные действия</span><strong>${prompt.candidateActionKeys.map((key) => key === "wait" ? "ожидание" : buildingNames[key as BuildingId] ?? key).join(" · ") || "терминальное"}</strong></div></div><form data-station-form="development" class="station-form">${field(valueLabel, "value", "", "0.01", expectedValue !== null)}<label class="input-field"><span>Действие, дающее максимум</span><select name="action"><option value="">Выберите действие</option>${options}</select></label><button class="primary-button" type="submit">Проверить ячейку</button></form>` : `<div class="success-note">Таблица Беллмана заполнена. Оптимальная стратегия: ${state.dpResult.policy.map((item) => item.action ? buildingNames[item.action] : "ожидание").join(" → ") || "нет допустимого плана"}.</div><label class="input-field construction-choice"><span>Постройка текущего цикла (можно изменить действие DP)</span><select data-construction-choice><option value="wait" ${state.constructionChoice === null ? "selected" : ""}>Подождать</option>${MISSION_CONFIG.availableBuildings.filter((building) => !state.colony.buildings[building]).map((building) => `<option value="${building}" ${state.constructionChoice === building ? "selected" : ""}>${buildingNames[building]}</option>`).join("")}</select></label>`}
    ${commonControls(state)}</div>`;
}

function commonControls(state: StationState): string {
  const learner = state.learning[state.active];
  const hint = state.hintVisible ? `<p class="hint-message">${safe(state.feedback)}</p>` : "";
  return `<div class="learning-tools">${actionButton("Подсказка", "hint", true)}${actionButton("Перезапустить станцию", "reset", true)}<small>Подсказок: ${learner.hintsUsed} · попыток: ${learner.attempts.length}</small></div>${hint}${state.extraParameter ? `<div class="feedback-note">Лишний параметр «${safe(state.extraParameter)}» добавлен явно: он не входит в текущую математическую модель и не меняет расчёт.</div>` : ""}<div class="learning-tools"><button type="button" class="text-button" data-station-action="extra-water">Добавить лишний параметр «запас воды»</button></div><div class="station-feedback" role="status" aria-live="polite">${safe(state.feedback)}</div>`;
}

const stationMeta: Record<StationId, { number: string; title: string; method: string; description: string }> = {
  reactor: { number: "01", title: "Режим реактора", method: "Метод Пиявинского—Шуберта", description: "Выбор мощности и расхода топлива." },
  energy: { number: "02", title: "Энергетическая сеть", method: "Множители Лагранжа", description: "Распределение энергии между объектами." },
  production: { number: "03", title: "Производственный план", method: "Симплекс-метод", description: "Выпуск еды и стройкомплектов." },
  development: { number: "04", title: "Развитие колонии", method: "Динамическое программирование", description: "Оптимальная стратегия на два цикла." },
};

export function renderStations(state: StationState): string {
  const stations = Object.keys(stationMeta) as StationId[];
  const current = stationMeta[state.active];
  const panel = state.active === "reactor" ? reactorPanel(state) : state.active === "energy" ? energyPanel(state) : state.active === "production" ? simplexPanel(state) : developmentPanel(state);
  return `<section class="page-intro compact-intro"><p class="eyebrow">МИССИЯ 01 · ЦИКЛ ${state.colony.completedCycles + 1} ИЗ ${MISSION_CONFIG.totalCycles}</p><h1>Рабочие станции</h1><p class="intro-copy">${stateSummary(state.colony)}. Выполните четыре метода, проверьте последствия и подтвердите цикл только после предпросмотра.</p></section>
  <nav class="station-tabs" aria-label="Станции оптимизации">${stations.map((id) => `<button type="button" class="station-tab${state.active === id ? " is-active" : ""}" data-station="${id}"><span>${stationMeta[id].number}</span>${stationMeta[id].title}</button>`).join("")}</nav>
  <section class="station-panel panel"><header class="station-panel-heading"><div><p class="eyebrow">${current.number} / ${current.method}</p><h2>${current.title}</h2><p>${current.description}</p></div><span class="station-progress">${state.active === "reactor" ? `${state.reactor.iteration} шагов` : state.active === "energy" ? state.energy.phase : state.active === "production" ? `${state.production.iteration} pivot` : `${state.development.rowIndex}/${state.development.rows.length} ячеек`}</span></header>${panel}</section>
  ${renderCycleReview(state)}`;
}

function collectedActions(state: StationState): CycleActions | null {
  const reactorUnit = state.reactor.status === "converged" ? state.reactor.best?.x : undefined;
  const energyEntry = state.energy.history.at(-1)?.input;
  const energy = energyEntry?.step === "allocation" ? energyEntry.value : null;
  if (reactorUnit === undefined || !energy || !state.productionPlan || !state.development.complete) return null;
  return { reactorUnit, energy, production: state.productionPlan, construction: state.constructionChoice };
}

function renderCycleReview(state: StationState): string {
  if (state.turnPreview) {
    const preview = state.turnPreview;
    const errors = preview.errors.length ? `<ul class="cycle-errors">${preview.errors.map((error) => `<li>${safe(error)}</li>`).join("")}</ul>` : "";
    const ledger = preview.resourceLedger
      ? `<div class="table-scroll"><table class="simplex-table"><thead><tr><th>Ресурс</th><th>Было</th><th>Приход</th><th>Расход</th><th>Итог</th></tr></thead><tbody>${(Object.entries(preview.resourceLedger) as Array<[keyof typeof preview.resourceLedger, (typeof preview.resourceLedger)[keyof typeof preview.resourceLedger]]>).map(([id, entry]) => `<tr><th>${{ food: "Еда", water: "Вода", ore: "Руда", kits: "Комплекты", fuel: "Топливо" }[id]}</th><td>${entry.before.toFixed(2)}</td><td>+${entry.added.toFixed(2)}</td><td>−${entry.spent.toFixed(2)}</td><td>${entry.after.toFixed(2)}</td></tr>`).join("")}</tbody></table></div>`
      : "";
    const projectName = preview.construction ? buildingNames[preview.construction] : "Ожидание без постройки";
    const constraintRows = `<li class="selected-project">Действие DP: ${projectName}</li>${preview.productionConstraints.map((item) => `<li>${safe(item.expression)}: ${item.used.toFixed(3)} / ${item.available.toFixed(3)} · ${item.satisfied ? "выполнено" : "нарушено"}</li>`).join("")}`;
    return `<section class="cycle-review panel"><div class="section-heading"><div><p class="eyebrow">ПРЕДПРОСМОТР · ЦИКЛ ${preview.cycleNumber}</p><h2>${preview.canApply ? "План можно применить" : "План требует исправлений"}</h2></div><span class="status-pill">${preview.status.kind === "ongoing" ? "КОЛОНИЯ ПРОДОЛЖИТ" : preview.status.kind === "won" ? "ПОБЕДА" : "РИСК ПРОВАЛА"}</span></div>${errors}<div class="lesson-data"><div><span>Энергия реактора</span><strong>E=${preview.energyProduced.toFixed(3)} · x=${state.reactor.best?.x.toFixed(4)}</strong></div><div><span>Устойчивость</span><strong>${preview.stabilityBefore} ${preview.stabilityChange >= 0 ? "+" : ""}${preview.stabilityChange} → ${preview.stabilityAfter}</strong></div></div><ul class="constraint-list">${constraintRows}</ul>${ledger}<div class="cycle-review-actions">${preview.canApply ? gameButton("Подтвердить цикл", "apply-cycle") : ""}${gameButton("Вернуться и изменить решения", "edit-cycle", true)}</div></section>`;
  }

  const actions = collectedActions(state);
  if (actions) {
    return `<section class="cycle-review panel"><div class="section-heading"><div><p class="eyebrow">ГОТОВНОСТЬ К ЦИКЛУ</p><h2>Все четыре метода дали результат</h2></div><span class="status-pill">ПРЕДПРОСМОТР ДО ФИКСАЦИИ</span></div><p class="panel-note">Режим реактора, распределение энергии, производственный план и действие DP будут проверены как единый переход. Запасы пока не изменены.</p>${gameButton("Рассчитать последствия цикла", "preview-cycle")}</section>`;
  }
  const checklist = [
    ["Реактор", state.reactor.status === "converged"],
    ["Лагранж", state.energy.phase === "complete"],
    ["Симплекс и план выпуска", state.production.status === "optimal" && state.productionPlan !== null],
    ["Таблица Беллмана", state.development.complete],
  ];
  return `<section class="cycle-review panel"><div class="section-heading"><div><p class="eyebrow">СБОРКА ЦИКЛА</p><h2>Завершите станции</h2></div><span class="status-pill">${checklist.filter(([, done]) => done).length} / 4 ГОТОВО</span></div><ul class="readiness-list">${checklist.map(([name, done]) => `<li class="${done ? "is-ready" : ""}"><span>${done ? "✓" : "○"}</span>${name}</li>`).join("")}</ul><p class="panel-note">Ошибочный или неоптимальный шаг не списывает ресурсы. Решение изменит колонию только после предпросмотра и подтверждения.</p></section>`;
}

export function handleStationSubmit(state: StationState, form: HTMLFormElement): StationState {
  const data = new FormData(form);
  const value = (key: string) => String(data.get(key) ?? "").trim();
  const number = (key: string) => value(key) === "" ? Number.NaN : Number(value(key).replace(",", "."));
  const parseList = (raw: string) => raw.split(/[;,\s]+/).filter(Boolean).map(Number);

  let requiredFields: string[] = [];
  if (form.dataset.stationForm === "reactor-parameters") requiredFields = ["lower", "upper", "lipschitz", "tolerance"];
  else if (form.dataset.stationForm === "reactor") requiredFields = ["x", "value"];
  else if (form.dataset.stationForm === "energy") {
    requiredFields = state.energy.phase === "lagrangian" ? ["sign", "constraint"]
      : state.energy.phase === "derivatives" ? ["numerators", "offset", "power", "coefficient"]
        : state.energy.phase === "lambda" ? ["lambda"] : ["farm", "factory", "habitat"];
  } else if (form.dataset.stationForm === "production") requiredFields = ["column", "row", "pivot"];
  else if (form.dataset.stationForm === "production-plan") requiredFields = ["food", "kits"];
  else if (form.dataset.stationForm === "development") {
    const row = state.development.rows[state.development.rowIndex];
    requiredFields = [...(row?.expectedValue === null ? [] : ["value"]), ...(row?.candidateActionKeys.length ? ["action"] : [])];
  }
  const emptyField = requiredFields.find((name) => value(name) === "");
  if (emptyField) {
    const message = `Поле «${emptyField}» пустое. Введите значение, необходимое для этого шага.`;
    const tracked = trackLearning(state, state.active, { type: "confirm-step", step: state.active }, { accepted: false, message, expected: "Заполните обязательные поля текущей формы." });
    return stationFeedback(tracked, message);
  }
  const numericFields = requiredFields.filter((name) => !["sign", "constraint", "action", "numerators"].includes(name));
  const malformedNumber = numericFields.find((name) => !Number.isFinite(number(name)));
  if (malformedNumber) {
    const message = `Поле «${malformedNumber}» должно содержать конечное число.`;
    const tracked = trackLearning(state, state.active, { type: "confirm-step", step: state.active }, { accepted: false, message, expected: "Введите число; десятичную запятую можно заменить точкой." });
    return stationFeedback(tracked, message);
  }
  if (requiredFields.includes("numerators")) {
    const numerators = parseList(value("numerators"));
    if (numerators.length !== 3 || numerators.some((entry) => !Number.isFinite(entry))) {
      const message = "Введите три конечных числителя через запятую, точку с запятой или пробел.";
      const tracked = trackLearning(state, "energy", { type: "confirm-step", step: "energy" }, { accepted: false, message, expected: "Три значения: ферма, завод, жилой модуль." });
      return stationFeedback(tracked, message);
    }
  }

  if (form.dataset.stationForm === "reactor-parameters") {
    const lower = number("lower");
    const upper = number("upper");
    const lipschitz = number("lipschitz");
    const tolerance = number("tolerance");
    const currentInterval = getReactorInterval(state.colony);
    const correctInterval = Math.abs(lower - currentInterval.minimum) <= MISSION_CONFIG.numericTolerance && Math.abs(upper - currentInterval.maximum) <= MISSION_CONFIG.numericTolerance;
    const model = { ...MISSION_CONFIG.reactor, lipschitzBound: lipschitz, searchTolerance: tolerance };
    const session = correctInterval ? createBrokenLinesSession(lower, upper, model) : null;
    const accepted = Boolean(session && session.status !== "invalid");
    const message = accepted ? "Интервал соответствует запасу топлива, а L и ε приняты. Выполните поиск по точкам." : !correctInterval ? `Границы должны совпадать с допустимым интервалом реактора [${currentInterval.minimum}, ${currentInterval.maximum}].` : session?.message ?? "Проверьте конечность L и положительную точность ε.";
    const tracked = trackLearning(state, "reactor", { type: "confirm-step", step: "reactor" }, { accepted, message, expected: `L ≥ ${getSafeLipschitzBound(currentInterval.minimum, currentInterval.maximum).toFixed(4)}; ε > 0.` });
    if (!accepted || !session) return stationFeedback(tracked, message);
    const previewSearch = solveBrokenLinesToEnd(lower, upper, model);
    const previewEnergy = MISSION_CONFIG.reactor.baseEnergy + MISSION_CONFIG.reactor.energyPerReactorUnit * (previewSearch.best?.x ?? lower);
    const previewAllocation = solveLagrangeToEnd(previewEnergy).allocation;
    return stationFeedback(tracked, message, {
      reactor: session,
      energy: createLagrangeSession(previewEnergy),
      productionEnergy: previewAllocation,
      production: createSimplexSession(createProductionSimplexProblem(state.colony, previewAllocation)),
      productionPlan: null,
    });
  }

  if (form.dataset.stationForm === "reactor") {
    const result = submitBrokenLinesSample(state.reactor, number("x"), number("value"));
    const tracked = trackLearning(state, "reactor", { type: "confirm-step", step: "reactor" }, { accepted: result.accepted, message: result.message });
    const updates: Partial<StationState> = { reactor: result.session };
    if (result.session.status === "converged" && result.session.best) {
      const energy = MISSION_CONFIG.reactor.baseEnergy + MISSION_CONFIG.reactor.energyPerReactorUnit * result.session.best.x;
      updates.energy = createLagrangeSession(energy);
      updates.productionPlan = null;
    }
    return stationFeedback(tracked, result.message, updates);
  }
  if (form.dataset.stationForm === "energy") {
    const session = state.energy;
    const input = session.phase === "lagrangian"
      ? { step: "lagrangian" as const, multiplierSign: value("sign") as "minus" | "plus", constraint: value("constraint") as "sum-minus-energy" | "energy-minus-sum" }
      : session.phase === "derivatives"
        ? { step: "derivatives" as const, numerators: parseList(value("numerators")) as [number, number, number], denominatorOffset: number("offset"), denominatorPower: number("power"), multiplierCoefficient: number("coefficient") }
        : session.phase === "lambda"
          ? { step: "lambda" as const, value: number("lambda") }
          : { step: "allocation" as const, value: { farm: number("farm"), factory: number("factory"), habitat: number("habitat") } };
    const result = stepLagrange(session, input);
    const tracked = trackLearning(state, "energy", { type: "confirm-step", step: "energy" }, { accepted: result.accepted, message: result.message, feasibleSuboptimal: result.session.completion === "feasible-suboptimal" });
    const updates: Partial<StationState> = { energy: result.session };
    const acceptedAllocation = result.session.history.at(-1)?.input;
    if (result.session.phase === "complete" && acceptedAllocation?.step === "allocation") {
      updates.productionEnergy = { ...acceptedAllocation.value };
      updates.production = createSimplexSession(createProductionSimplexProblem(state.colony, acceptedAllocation.value));
      updates.productionPlan = null;
    }
    return stationFeedback(tracked, result.message, updates);
  }
  if (form.dataset.stationForm === "production") {
    const column = number("column");
    const row = number("row");
    const submittedPivot = number("pivot");
    const expectedPivot = state.production.tableau[row]?.[column];
    if (expectedPivot === undefined || !Number.isFinite(expectedPivot) || Math.abs(expectedPivot - submittedPivot) > state.production.tolerance) {
      const message = "Разрешающий элемент не совпадает с пересечением выбранных строки и столбца. Перепроверьте таблицу.";
      const tracked = trackLearning(state, "production", { type: "confirm-step", step: "production" }, { accepted: false, message, expected: "В разрешающий элемент переносится коэффициент на пересечении выбранных строки и столбца." });
      return stationFeedback(tracked, message);
    }
    const result = stepSimplex(state.production, column, row);
    const selected = trackLearning(state, "production", { type: "select-pivot", row, column });
    const tracked = trackLearning(selected, "production", { type: "confirm-step", step: "production" }, { accepted: result.accepted, message: result.message });
    return stationFeedback(tracked, result.message, { production: result.session });
  }
  if (form.dataset.stationForm === "production-plan") {
    const food = number("food");
    const kits = number("kits");
    const reactorUnit = state.reactor.best?.x;
    if (reactorUnit === undefined || state.energy.phase !== "complete") {
      return stationFeedback(state, "Сначала завершите реактор и распределение энергии.");
    }
    const candidate: ProductionPlan = { food, kits };
    const result = previewTransition(state.colony, { reactorUnit, energy: state.productionEnergy, production: candidate, construction: null });
    if (!result.canApply) {
      const message = result.errors.join(" ");
      const tracked = trackLearning(state, "production", { type: "confirm-step", step: "production" }, { accepted: false, message });
      return stationFeedback(tracked, message);
    }
    const optimum = getSimplexSolution(state.production)?.objectiveValue ?? 0;
    const submittedObjective = food * MISSION_CONFIG.production.foodObjectiveWeight + kits * MISSION_CONFIG.production.kitsObjectiveWeight;
    const suboptimal = submittedObjective < optimum - MISSION_CONFIG.numericTolerance;
    const message = suboptimal ? "План допустим, но уступает оптимуму симплекс-таблицы. Его можно применить и увидеть последствия для колонии." : "Производственный план допустим и оптимален.";
    const tracked = trackLearning(state, "production", { type: "confirm-step", step: "production" }, { accepted: true, message, feasibleSuboptimal: suboptimal });
    return stationFeedback(tracked, message, { productionPlan: candidate });
  }
  const submittedValue = value("value") === "" ? null : number("value");
  const submittedAction = value("action") || null;
  const result = stepDynamicProgramming(state.development, submittedValue, submittedAction);
  const tracked = trackLearning(state, "development", { type: "confirm-step", step: "development" }, { accepted: result.accepted, message: result.message });
  return stationFeedback(tracked, result.message, { development: result.session });
}

export function handleStationAction(state: StationState, action: string): StationState {
  if (action === "hint") {
    const tracked = trackLearning(state, state.active, { type: "request-hint" });
    return { ...tracked, hintVisible: true, feedback: tracked.learning[state.active].attempts.at(-1)?.feedback.message ?? "Подсказка" };
  }
  if (action === "reset") return resetStation(state);
  if (action === "extra-water") {
    const tracked = trackLearning(state, state.active, { type: "add-extra-parameter", parameter: "запас воды", value: String(state.colony.resources.water) });
    return stationFeedback(tracked, "Лишний параметр добавлен явно. Он остаётся вне функции/ограничений текущей модели.", { extraParameter: "запас воды" });
  }
  return state;
}

export function withActiveStation(state: StationState, station: string): StationState {
  if (!(station in stationMeta)) return state;
  return { ...state, active: station as StationId, hintVisible: false };
}

export function withConstructionChoice(state: StationState, value: string): StationState {
  if (value === "wait") return { ...state, constructionChoice: null, turnPreview: null };
  if (!(MISSION_CONFIG.availableBuildings as readonly string[]).includes(value)) return state;
  return { ...state, constructionChoice: value as BuildingId, turnPreview: null };
}

export function handleGameAction(state: StationState, action: string): StationState {
  if (action === "preview-cycle") {
    const actions = collectedActions(state);
    if (!actions) return stationFeedback(state, "Сначала завершите все четыре метода.");
    const turnPreview = previewTransition(state.colony, actions);
    return { ...state, turnPreview, feedback: turnPreview.canApply ? "Предпросмотр готов. Проверьте баланс и подтвердите переход." : turnPreview.errors.join(" ") };
  }
  if (action === "edit-cycle") return { ...state, turnPreview: null, feedback: "Предпросмотр очищен. Измените решение на нужной станции." };
  if (action === "apply-cycle") {
    if (!state.turnPreview?.canApply) return stationFeedback(state, "Сначала получите допустимый предпросмотр цикла.");
    try {
      const nextColony = applyTurn(state.colony, state.turnPreview);
      const status = getMissionStatus(nextColony);
      if (status.kind === "ongoing") return createStationState(nextColony, state.turnPreview);
      return {
        ...state,
        colony: nextColony,
        lastResult: state.turnPreview,
        turnPreview: null,
        feedback: status.kind === "won" ? "Миссия завершена победой." : `Миссия завершена: ${status.reason}.`,
      };
    } catch (error) {
      return stationFeedback(state, error instanceof Error ? error.message : "Не удалось зафиксировать цикл.");
    }
  }
  if (action === "restart-mission") return createStationState();
  return state;
}

