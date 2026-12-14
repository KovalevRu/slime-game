import {
  createProductionSimplexProblem,
  dieselCost,
  getLowerEnvelopeAt,
  getNextPivot,
  getSimplexSolution,
  solveLagrangeToEnd,
  solveSimplexToEnd,
} from "../algorithms/index.ts";
import {
  collectShiftDecisions,
  getActiveDieselLoad,
  getEffectiveEnergyBudget,
  type GameSession,
  type StationId,
} from "../app/session.ts";
import { MISSION_CONFIG, getShiftEvent } from "../domain/mission.ts";
import {
  getBatteryDeltaBounds,
  getBatteryRateLimit,
  getDieselInterval,
  getEnergyCaps,
  getSolarEnergy,
} from "../domain/model.ts";
import type { LineSwitchId, UpgradeId } from "../domain/types.ts";
import type { LearningFeedback } from "../learning/index.ts";

export type StationUiMode = "interactive" | "manual";
export type ModalMode = StationId | "preview" | null;

function safe(value: string): string {
  return value.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

function fmt(value: number, digits = 2): string {
  return value.toFixed(digits).replace(".", ",");
}

const recoveryShort: Record<string, string> = {
  repair: "Ремонт линии Б1–Б2",
  inverter: "Солнечный инверторный блок",
  battery: "Аккумуляторный модуль",
  wait: "Отложить строительство",
};

function field(label: string, name: string, value = "", placeholder = ""): string {
  return `<label class="input-field">
    <span>${label}</span>
    <input name="${name}" type="text" value="${safe(value)}" placeholder="${safe(placeholder)}" autocomplete="off" />
  </label>`;
}

function renderModeSwitch(station: StationId, mode: StationUiMode): string {
  return `
    <div class="station-toolbar">
      <div class="mode-switch" role="tablist" aria-label="Режим работы метода">
        <button type="button" role="tab" aria-selected="${mode === "interactive"}" class="mode-tab${mode === "interactive" ? " is-active" : ""}" data-station-mode="${station}:interactive">
          Интерактивный режим
        </button>
        <button type="button" role="tab" aria-selected="${mode === "manual"}" class="mode-tab${mode === "manual" ? " is-active" : ""}" data-station-mode="${station}:manual">
          Пошаговый расчёт
        </button>
      </div>
      <div class="toolbar-actions">
        <button type="button" class="chip-button" data-game-action="hint">Подсказка</button>
        <button type="button" class="chip-button" data-game-action="reset-station">Сбросить</button>
      </div>
    </div>
  `;
}

function renderFeedbackCard(fb: LearningFeedback): string {
  const tone =
    fb.kind === "incorrect-step" || fb.kind === "empty-input" || fb.kind === "invalid-input"
      ? "fb-error"
      : fb.kind === "feasible-suboptimal" || fb.kind === "extra-parameter"
        ? "fb-warn"
        : fb.kind === "hint"
          ? "fb-hint"
          : "fb-ok";

  const details: string[] = [];
  if (fb.rule) details.push(`Правило: ${fb.rule}`);
  if (fb.checkedCondition) details.push(`Условие: ${fb.checkedCondition}`);
  if (fb.consequence) details.push(`Последствие: ${fb.consequence}`);

  return `
    <div class="feedback-box ${tone}" role="status" aria-live="polite">
      <div class="feedback-head"><strong>${safe(fb.title)}</strong></div>
      <p>${safe(fb.message)}</p>
      ${details.length > 0 ? `<ul class="feedback-details">${details.map((d) => `<li>${safe(d)}</li>`).join("")}</ul>` : ""}
    </div>`;
}

function renderBatteryControls(session: GameSession): string {
  const bounds = getBatteryDeltaBounds(session.state);
  const limit = getBatteryRateLimit(session.state);
  const charge = session.state.batteryCharge;
  const cap = session.state.batteryCapacity;
  const options: Array<{ label: string; delta: number; disabled: boolean }> = [
    { label: `Разрядить (${bounds.minDelta.toFixed(2)})`, delta: bounds.minDelta, disabled: bounds.minDelta >= -0.01 },
    { label: "В резерве (0)", delta: 0, disabled: false },
    { label: `Зарядить (+${bounds.maxDelta.toFixed(2)})`, delta: bounds.maxDelta, disabled: bounds.maxDelta <= 0.01 },
  ];
  return `
    <div class="subcard">
      <div class="subcard-head">
        <strong>Накопитель энергии (ΔB)</strong>
        <span>Заряд ${fmt(charge)} / ${fmt(cap)} (лимит ±${fmt(limit)} за смену)</span>
      </div>
      <div class="pill-row">
        ${options
          .map((opt) => {
            const active = Math.abs(session.batteryDelta - opt.delta) <= 0.005;
            return `<button type="button" class="chip-button${active ? " is-selected" : ""}" data-battery-delta="${opt.delta.toFixed(2)}" ${opt.disabled ? "disabled" : ""}>${opt.label}</button>`;
          })
          .join("")}
      </div>
    </div>
  `;
}

function renderDieselPlotSvg(session: GameSession): string {
  const { state, dieselSession } = session;
  const interval = getDieselInterval(state);
  const lo = dieselSession.interval.lower;
  const hi = Math.max(lo + 0.01, interval.maximum);
  const draftX = Math.max(lo, Math.min(hi, Number(session.draftDieselX) || hi * 0.55));

  const plotPoints = Array.from({ length: 61 }, (_, idx) => {
    const x = lo + ((hi - lo) * idx) / 60;
    const c = dieselCost(x);
    const l =
      dieselSession.samples.length > 0
        ? getLowerEnvelopeAt(dieselSession.samples, dieselSession.lipschitzBound, x)
        : c;
    return { x, c, l };
  });
  const yVals = plotPoints.flatMap((pt) => [pt.c, pt.l]);
  const minY = Math.min(...yVals);
  const maxY = Math.max(...yVals);
  const spanY = Math.max(0.05, maxY - minY);
  const px = (x: number) => 36 + ((x - lo) / (hi - lo)) * 568;
  const py = (y: number) => 148 - ((y - minY) / spanY) * 112;

  const lowerPath = plotPoints
    .map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)},${py(p.l).toFixed(1)}`)
    .join(" ");
  const revealedCurve =
    dieselSession.status === "converged"
      ? `<path d="${plotPoints.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)},${py(p.c).toFixed(1)}`).join(" ")}" fill="none" stroke="#8ab072" stroke-width="2.2" />`
      : "";

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((t) => {
      const gx = 36 + t * 568;
      const xv = lo + t * (hi - lo);
      return `<path d="M${gx.toFixed(1)} 24V150" stroke="#2a2720" stroke-width="1"/>
        <text x="${gx.toFixed(1)}" y="168" fill="#9c9280" font-size="10" text-anchor="middle">${xv.toFixed(2)}</text>`;
    })
    .join("");

  return `
    <svg class="lesson-plot" data-diesel-plot data-lo="${lo}" data-hi="${hi}" viewBox="0 0 640 180" role="img" aria-label="График метода ломаных">
      ${gridLines}
      <path d="M36 148H604M36 24V148" stroke="#5b5344" fill="none" />
      ${revealedCurve}
      <path d="${lowerPath}" fill="none" stroke="#e2a743" stroke-width="1.8" stroke-dasharray="5 4" />
      <line x1="${px(draftX).toFixed(1)}" y1="24" x2="${px(draftX).toFixed(1)}" y2="148" stroke="#84ab67" stroke-width="1.6" opacity="0.75" />
      ${dieselSession.nextPoint !== null ? `<line x1="${px(dieselSession.nextPoint).toFixed(1)}" y1="24" x2="${px(dieselSession.nextPoint).toFixed(1)}" y2="148" stroke="#e2a743" stroke-dasharray="2 3" opacity="0.85" />` : ""}
      ${dieselSession.samples
        .map(
          (s) =>
            `<circle cx="${px(s.x).toFixed(1)}" cy="${py(s.value).toFixed(1)}" r="4.5" fill="#e2a743" stroke="#141310" stroke-width="1.3" />`,
        )
        .join("")}
      <text x="42" y="16" fill="#9bc284" font-size="10">Клик по графику = точка замера x</text>
      <text x="430" y="16" fill="#e2a743" font-size="10">Нижняя ломаная ℓ(x)</text>
    </svg>
  `;
}

function renderDieselPanel(session: GameSession, mode: StationUiMode, fb: LearningFeedback): string {
  const { state, dieselSession } = session;
  const interval = getDieselInterval(state);
  const solar = getSolarEnergy(state);
  const activeLoad = getActiveDieselLoad(session);
  const budget = getEffectiveEnergyBudget(session);

  const lo = dieselSession.interval.lower;
  const hi = Math.max(lo + 0.01, interval.maximum);
  const draftX = Math.max(lo, Math.min(hi, Number(session.draftDieselX) || hi * 0.55));
  const gapText = Number.isFinite(dieselSession.optimalityGap) ? fmt(dieselSession.optimalityGap, 4) : "—";
  const fuelAfter = Math.max(0, state.fuel - (0.2 + 0.8 * (activeLoad ?? draftX)));

  const interactiveBody = `
    <div class="subcard pressure-console">
      <div class="subcard-head">
        <strong>Нагрузка x = <span data-rpm-val>${draftX.toFixed(2)}</span></strong>
        <span>Выработка E = <b data-rpm-pwr>${(2 + 8 * draftX).toFixed(2)}</b> · Расход F = <b data-rpm-fuel>${(0.2 + 0.8 * draftX).toFixed(2)}</b></span>
      </div>
      <div class="wheel-row">
        <input type="range" min="${lo.toFixed(2)}" max="${hi.toFixed(2)}" step="0.01" value="${draftX.toFixed(2)}" data-rpm-slider />
        <button type="button" class="primary-button" data-tune-rpm>Замерить C(x)</button>
      </div>
      <div class="pill-row">
        ${
          dieselSession.nextPoint !== null && dieselSession.status !== "converged"
            ? `<button type="button" class="chip-button is-recommended" data-probe-x="${dieselSession.nextPoint.toFixed(4)}">★ Замер в минимуме ломаной (${dieselSession.nextPoint.toFixed(3)})</button>`
            : ""
        }
        <button type="button" class="chip-button" data-apply-suboptimal-x>Применить x=${draftX.toFixed(2)} (допустимый режим)</button>
      </div>
      <div class="algorithm-status">
        <span>Замеров: <b>${dieselSession.samples.length}</b></span>
        <span>Разрыв: <b>${gapText}</b> (цель ≤ ${fmt(dieselSession.tolerance, 2)})</span>
        <strong>${dieselSession.status === "converged" ? "✓ Сошлось к оптимуму" : "Уточняйте ломаную"}</strong>
      </div>
    </div>
    ${renderDieselPlotSvg(session)}
  `;

  const manualBody = !session.dieselSetupConfirmed
    ? `
      <form data-station-form="diesel-params" class="station-form">
        <p class="form-instruction">
          <strong>Шаг 1 (Постановка):</strong> Определите интервал <code>x ∈ [0; min(1, (F−0,2)/0,8)]</code> при запасе топлива <b>${fmt(state.fuel)}</b>, константу Липшица <code>L ≥ 1,2</code> и точность <code>ε = 0,05</code>.
        </p>
        ${field("Нижняя граница x_min", "lower", "0")}
        ${field("Верхняя граница x_max", "upper", hi.toFixed(2))}
        ${field("Константа Липшица L", "lipschitz", "1.2")}
        ${field("Точность ε", "epsilon", "0.05")}
        <button type="submit" class="primary-button">Подтвердить параметры поиска</button>
      </form>
    `
    : `
      ${renderDieselPlotSvg(session)}
      <div class="algorithm-status">
        <span>Интервал: [${lo.toFixed(2)}; ${hi.toFixed(3)}] · L=${dieselSession.lipschitzBound}</span>
        <span>Разрыв: <b>${gapText}</b> ≤ ${dieselSession.tolerance}</span>
        <strong>${dieselSession.status === "converged" ? "✓ Поиск завершён" : `След. x ≈ ${dieselSession.nextPoint?.toFixed(3) ?? "—"}`}</strong>
      </div>
      <form data-station-form="diesel-sample" class="station-form">
        <p class="form-instruction">
          <strong>Шаг 2 (Вычисление):</strong> Выберите точку <code>x</code> (можно кликом по графику) и введите значение <code>C(x) = (x − 0,7)² + 0,4x + 0,03·sin(6πx)</code> числом или формулой.
        </p>
        ${field("Точка x", "x", session.draftDieselX, "0.57")}
        ${field("Значение C(x)", "value", "", "(x-0.7)^2+0.4*x+0.03*sin(6*pi*x)")}
        <button type="submit" class="primary-button" ${dieselSession.status === "converged" ? "disabled" : ""}>Добавить замер</button>
      </form>
      <details class="subcard">
        <summary>Применить допустимый неоптимальный режим вручную</summary>
        <form data-station-form="diesel-suboptimal" class="station-form">
          ${field("Допустимая нагрузка x", "x", draftX.toFixed(3))}
          <button type="submit" class="secondary-button">Применить как допустимый</button>
        </form>
      </details>
    `;

  return `
    <div class="station-workspace">
      ${renderModeSwitch("diesel", mode)}
      <div class="lesson-context">
        <strong>Задача 01 · Дизель-генератор и накопитель</strong>
        <p>Топливо: <b>${fmt(state.fuel)}</b> → допустимый интервал <code>x ∈ [0; ${hi.toFixed(3)}]</code>. Солнечная генерация смены: <b>+${fmt(solar)}</b>.</p>
      </div>

      ${mode === "interactive" ? interactiveBody : manualBody}

      ${renderBatteryControls(session)}

      <div class="${activeLoad !== null ? "success-note" : "subcard"}">
        <strong>Влияние на следующие этапы (02 Сеть и Смена 2):</strong>
        ${
          activeLoad !== null
            ? `Задано <b>x = ${activeLoad.toFixed(3)}</b>. Бюджет для подстанции (02): <b>${fmt(budget)}</b> (= дизель ${fmt(2 + 8 * activeLoad)} + солнце ${fmt(solar)} ${session.batteryDelta >= 0 ? `− ${fmt(session.batteryDelta)}` : `+ ${fmt(-session.batteryDelta)}`}). Остаток топлива на Смену 2: <b>${fmt(fuelAfter)}</b>.`
            : `Выберите режим работы генератора (сойдитесь методом ломаных или примените допустимое x), чтобы зафиксировать бюджет энергии.`
        }
      </div>

      ${renderFeedbackCard(fb)}

      <details class="theory-card">
        <summary>Теория: Метод ломаных (Пиявского–Шуберта)</summary>
        <div class="theory-body">
          <p><strong>Постановка:</strong> минимизировать невыпуклую функцию потерь и износа на интервале <code>[x_min; x_max]</code>:</p>
          <p class="formula-line">C(x) = (x − 0,7)² + 0,4x + 0,03·sin(6πx), &nbsp; E_diesel(x) = 2 + 8x, &nbsp; расход F = 0,2 + 0,8x</p>
          <p><strong>Алгоритм:</strong></p>
          <ol class="compact-list">
            <li>Используем оценку Липшица <code>L = 1,2</code> (|C'(x)| ≤ L): для каждой замеренной точки xᵢ функция не опускается ниже конуса <code>C(xᵢ) − L|x − xᵢ|</code>.</li>
            <li>Строим нижнюю оценочную ломаную <code>ℓ(x) = maxᵢ (C(xᵢ) − L|x − xᵢ|)</code> и находим её минимум x_next.</li>
            <li>Выполняем новый замер C(x_next) и повторяем, пока разрыв <code>minᵢ C(xᵢ) − min ℓ(x) ≤ ε = 0,05</code>.</li>
          </ol>
        </div>
      </details>
    </div>
  `;
}

function renderLagrangePanel(session: GameSession, mode: StationUiMode, fb: LearningFeedback): string {
  const { switches, state, lagrangeSession } = session;
  const caps = getEnergyCaps(switches);
  const budget = getEffectiveEnergyBudget(session);

  const switchItems: Array<{ id: LineSwitchId; label: string; capText: string; locked?: boolean }> = [
    { id: "residential", label: "Жилой квартал", capText: "до 5" },
    { id: "branch", label: "Блоки Б1–Б2", capText: state.assets.branchDamaged ? "обрыв" : "свет блокам", locked: state.assets.branchDamaged },
    { id: "pump", label: "Водонасосная", capText: "до 4" },
    { id: "workshop", label: "Цех", capText: "до 3" },
  ];

  const lam = session.draftLambda;
  const wRes = caps.residential > 0 ? Math.min(caps.residential, Math.max(0, 5 / lam - 1)) : 0;
  const wPump = caps.pump > 0 ? Math.min(caps.pump, Math.max(0, 4 / lam - 1)) : 0;
  const wWork = caps.workshop > 0 ? Math.min(caps.workshop, Math.max(0, 3 / lam - 1)) : 0;
  const wSum = wRes + wPump + wWork;
  const capSum = caps.residential + caps.pump + caps.workshop;
  const targetE = Math.min(budget, capSum);
  const diff = wSum - targetE;
  const balanced = Math.abs(diff) <= 0.12 && wSum <= budget + 0.005;
  const optSol = solveLagrangeToEnd(budget, MISSION_CONFIG.lagrange.weights, [caps.residential, caps.pump, caps.workshop]);

  const applied = session.allocation;
  const shownRes = applied?.residential ?? wRes;
  const shownPump = applied?.pump ?? wPump;
  const shownWork = applied?.workshop ?? wWork;
  const utilityVal = 5 * Math.log1p(wRes) + 4 * Math.log1p(wPump) + 3 * Math.log1p(wWork);

  const interactiveBody = `
    <div class="subcard pressure-console">
      <div class="subcard-head">
        <strong>Множитель Лагранжа λ = <span data-lam-val>${lam.toFixed(2)}</span></strong>
        <span class="${wSum > budget + 0.005 ? "text-danger" : balanced ? "text-ok" : "text-warn"}" data-lam-balance>
          Σe = ${wSum.toFixed(2)} / ${targetE.toFixed(2)} (${diff > 0 ? "+" : ""}${diff.toFixed(2)}) · U = ${utilityVal.toFixed(2)}
        </span>
      </div>
      <div class="wheel-row">
        <button type="button" class="chip-button" data-lambda-step="-0.05">−0,05</button>
        <button type="button" class="chip-button" data-lambda-step="-0.01">−0,01</button>
        <input type="range" min="0.25" max="3.20" step="0.01" value="${lam.toFixed(2)}" data-lambda-slider />
        <button type="button" class="chip-button" data-lambda-step="0.01">+0,01</button>
        <button type="button" class="chip-button" data-lambda-step="0.05">+0,05</button>
      </div>

      <div class="meter-grid">
        <div class="meter-row">
          <span>Дома e_r (w=5 · норма ≥ 3)</span>
          <div class="meter-bar"><div class="meter-fill${wRes < 3 && caps.residential > 0 ? " is-low" : ""}" style="width:${(wRes / 5) * 100}%"></div></div>
          <strong data-lam-res>${wRes.toFixed(2)} / ${caps.residential}</strong>
        </div>
        <div class="meter-row">
          <span>Насос e_p (w=4 · +0,6 воды/ед.)</span>
          <div class="meter-bar"><div class="meter-fill" style="width:${(wPump / 4) * 100}%"></div></div>
          <strong data-lam-pump>${wPump.toFixed(2)} / ${caps.pump}</strong>
        </div>
        <div class="meter-row">
          <span>Цех e_w (w=3 · для Симплекса)</span>
          <div class="meter-bar"><div class="meter-fill" style="width:${(wWork / 3) * 100}%"></div></div>
          <strong data-lam-work>${wWork.toFixed(2)} / ${caps.workshop}</strong>
        </div>
      </div>

      <div class="preview-actions">
        <button type="button" class="primary-button" data-apply-wheel-direct>Применить распределение ККТ</button>
      </div>
    </div>

    <details class="subcard">
      <summary>Ручной ввод распределения e_r, e_p, e_w (для проверки перекоса или ограничений)</summary>
      <form data-station-form="lagrange-direct" class="station-form">
        ${field("Дома e_r", "residential", wRes.toFixed(2))}
        ${field("Насос e_p", "pump", wPump.toFixed(2))}
        ${field("Цех e_w", "workshop", wWork.toFixed(2))}
        <button class="secondary-button" type="submit">Применить вручную</button>
      </form>
    </details>
  `;

  let manualPhaseForm = "";
  if (lagrangeSession.phase === "lagrangian") {
    manualPhaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 1/4:</strong> Запишите функцию Лагранжа для максимизации U при ограничении Σe ≤ E.</p>
        <label class="input-field">
          <span>Знак перед λ</span>
          <select name="sign"><option value="minus">− λ</option><option value="plus">+ λ</option></select>
        </label>
        <label class="input-field">
          <span>Вид скобки ограничения</span>
          <select name="constraint"><option value="sum-minus-energy">(e_r + e_p + e_w − E)</option><option value="energy-minus-sum">(E − e_r − e_p − e_w)</option></select>
        </label>
        <button type="submit" class="primary-button">Проверить функцию Лагранжа</button>
      </form>
    `;
  } else if (lagrangeSession.phase === "derivatives") {
    manualPhaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 2/4:</strong> Введите числители весов <code>w_r, w_p, w_w</code> (0 для отключённой линии) и параметры производной <code>wᵢ / (offset + eᵢ)^power − coeff·λ = 0</code>.</p>
        ${field("Веса w_r, w_p, w_w", "numerators", `${caps.residential > 0 ? 5 : 0}, ${caps.pump > 0 ? 4 : 0}, ${caps.workshop > 0 ? 3 : 0}`)}
        ${field("Сдвиг в знаменателе", "offset", "1")}
        ${field("Степень знаменателя", "power", "1")}
        ${field("Коэффициент при λ", "coefficient", "1")}
        <button type="submit" class="primary-button">Проверить стационарность</button>
      </form>
    `;
  } else if (lagrangeSession.phase === "lambda") {
    manualPhaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 3/4:</strong> Найдите <code>λ</code> из уравнения баланса <code>Σ clip(wᵢ/λ − 1, 0, cᵢ) = ${targetE.toFixed(2)}</code>.</p>
        ${field("Множитель λ", "lambda", lam.toFixed(3), optSol.lambda.toFixed(3))}
        <button type="submit" class="primary-button">Проверить λ</button>
      </form>
    `;
  } else if (lagrangeSession.phase === "allocation") {
    manualPhaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 4/4:</strong> Вычислите вектор <code>(e_r, e_p, e_w)</code> по формуле <code>clip(wᵢ/λ − 1, 0, cᵢ)</code>.</p>
        ${field("Дома e_r", "residential", wRes.toFixed(2))}
        ${field("Насос e_p", "pump", wPump.toFixed(2))}
        ${field("Цех e_w", "workshop", wWork.toFixed(2))}
        <button type="submit" class="primary-button">Подтвердить распределение</button>
      </form>
    `;
  } else {
    const r = applied?.residential ?? 0;
    const p = applied?.pump ?? 0;
    const w = applied?.workshop ?? 0;
    const uDone = 5 * Math.log1p(r) + 4 * Math.log1p(p) + 3 * Math.log1p(w);
    manualPhaseForm = `
      <div class="subcard">
        <div class="subcard-head">
          <strong>Пошаговый разбор ККТ завершён</strong>
          <span>Оптимум λ* = ${optSol.lambda.toFixed(3)} · U(e) = ${uDone.toFixed(2)}</span>
        </div>
        <ol class="compact-list">
          <li>Функция Лагранжа: <code>L(e, λ) = U(e) − λ(e_r + e_p + e_w − ${fmt(budget)})</code>.</li>
          <li>Стационарность: <code>${caps.residential > 0 ? "5/(1+e_r)" : "0"} = ${caps.pump > 0 ? "4/(1+e_p)" : "0"} = ${caps.workshop > 0 ? "3/(1+e_w)" : "0"} = λ</code>.</li>
          <li>Применённое распределение: <b>Дома e_r = ${fmt(r)}</b>, <b>Насос e_p = ${fmt(p)}</b>, <b>Цех e_w = ${fmt(w)}</b> (сумма ${fmt(r + p + w)}).</li>
        </ol>
        <div class="preview-actions">
          <button type="button" class="secondary-button" data-game-action="reset-station">Пройти шаги заново</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="station-workspace">
      ${renderModeSwitch("lagrange", mode)}
      <div class="lesson-context">
        <strong>Задача 02 · Энергосеть и подстанция · Бюджет E = ${fmt(budget)}</strong>
        <p>Распределите доступный бюджет энергии (из этапа 01) между жилым сектором, насосом и цехом при текущих рубильниках.</p>
      </div>

      <div class="subcard">
        <div class="subcard-head"><strong>Выключатели линий</strong><span>Отключённая ветка имеет лимит cᵢ = 0</span></div>
        <div class="switch-grid">
          ${switchItems
            .map((item) => {
              const on = !item.locked && switches[item.id];
              return `<button type="button" class="switch-tile ${item.locked ? "is-locked" : on ? "is-on" : "is-off"}" data-toggle-switch="${item.id}" ${item.locked ? 'aria-disabled="true"' : ""}>
                <strong>${item.label}</strong>
                <small>${item.capText} · ${item.locked ? "ОБРЫВ" : on ? "ВКЛ" : "ВЫКЛ"}</small>
              </button>`;
            })
            .join("")}
        </div>
      </div>

      ${mode === "interactive" ? interactiveBody : manualPhaseForm}

      <div class="${applied ? "success-note" : "subcard"}">
        <strong>Последствия для посёлка и этапа 03:</strong>
        Дома получают <b>${fmt(shownRes)}</b> (${shownRes >= 3 && switches.residential ? "комфорт сохранится/вырастет" : "угроза падения комфорта"}),
        насос даст <b>+${fmt(0.6 * shownPump)} воды</b> (при расходе 1,5),
        цех (03) получит энерголимит <b>e_w = ${fmt(switches.workshop ? shownWork : 0)}</b>.
      </div>

      ${renderFeedbackCard(fb)}

      <details class="theory-card">
        <summary>Теория: Множители Лагранжа и условия ККТ</summary>
        <div class="theory-body">
          <p><strong>Постановка:</strong> максимизировать суммарную логарифмическую полезность питания трёх секторов:</p>
          <p class="formula-line">U(e) = 5·ln(1 + e_r) + 4·ln(1 + e_p) + 3·ln(1 + e_w), &nbsp; Σeᵢ ≤ E, &nbsp; 0 ≤ eᵢ ≤ cᵢ</p>
          <p><strong>Условия Каруша–Куна–Таккера (ККТ):</strong></p>
          <ol class="compact-list">
            <li>Функция Лагранжа: <code>L(e, λ) = U(e) − λ(e_r + e_p + e_w − E)</code>.</li>
            <li>С учётом двусторонних ограничений оптимальная доля каждого потребителя равна <code>eᵢ*(λ) = clip(wᵢ/λ − 1, 0, cᵢ)</code>.</li>
            <li>Множитель <code>λ &gt; 0</code> подбирается так, чтобы суммарный отбор совпал с бюджетом <code>E</code> (либо равен 0 при полном насыщении <code>Σcᵢ</code>).</li>
          </ol>
        </div>
      </details>
    </div>
  `;
}

function renderSimplexTableauHtml(session: GameSession, interactiveClickMode: boolean): string {
  const { simplexSession, draftSimplexRow, draftSimplexCol } = session;
  const { tableau, variableNames, basis } = simplexSession;
  if (tableau.length === 0) return "";

  const cols = variableNames.length;
  const suggestion = getNextPivot(simplexSession);
  const ratioCol =
    draftSimplexCol !== ""
      ? Number(draftSimplexCol)
      : suggestion.kind === "pivot"
        ? suggestion.enteringColumn
        : -1;

  return `
    <div class="table-scroll">
      <table class="simplex-table" aria-label="Симплекс-таблица">
        <thead>
          <tr>
            <th>Базис</th>
            ${variableNames.map((v) => `<th>${safe(v)}</th>`).join("")}
            <th>b</th>
            ${ratioCol >= 0 ? `<th>b / a</th>` : ""}
          </tr>
        </thead>
        <tbody>
          ${tableau
            .map((row, rIdx) => {
              const isZ = rIdx === tableau.length - 1;
              const basisName = isZ ? "Z" : variableNames[basis[rIdx]!] ?? "—";
              const rhs = row[cols] ?? 0;
              const aCol = ratioCol >= 0 ? row[ratioCol] ?? 0 : 0;
              const ratioText = !isZ && ratioCol >= 0 ? (aCol > 1e-6 ? (rhs / aCol).toFixed(2) : "—") : "";

              return `<tr>
                <th>${safe(basisName)}</th>
                ${row
                  .slice(0, cols)
                  .map((val, cIdx) => {
                    const isNegZ = isZ && val < -1e-6;
                    const isSelected = draftSimplexRow === String(rIdx) && draftSimplexCol === String(cIdx);
                    const clickable = !isZ && val > 1e-6 && simplexSession.status !== "optimal";
                    const cls = [
                      isNegZ ? "negative-cell" : "",
                      clickable ? "clickable-cell" : "",
                      isSelected ? "selected-cell" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    const attr = clickable ? `data-simplex-cell="${rIdx}:${cIdx}"` : "";
                    const title = interactiveClickMode && clickable ? ' title="Выбрать клетку pivot"' : "";
                    return `<td class="${cls}" ${attr}${title}>${val.toFixed(2)}</td>`;
                  })
                  .join("")}
                <td><strong>${rhs.toFixed(2)}</strong></td>
                ${ratioCol >= 0 ? `<td>${ratioText}</td>` : ""}
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderSimplexPanel(session: GameSession, mode: StationUiMode, fb: LearningFeedback): string {
  const { simplexSession, state } = session;
  const workshopEnergy = session.switches.workshop
    ? session.allocation?.workshop ?? simplexSession.problem.constraints[1]?.bound ?? 0
    : 0;
  const problem = createProductionSimplexProblem(state, workshopEnergy);
  const solved = solveSimplexToEnd(problem);
  const optSol = getSimplexSolution(solved);
  const curSol = getSimplexSolution(simplexSession);

  const curC = session.productionPlan?.cable ?? curSol?.originalVariables[0] ?? 0;
  const curP = session.productionPlan?.parts ?? curSol?.originalVariables[1] ?? 0;

  const optC = Math.floor((optSol?.originalVariables[0] ?? 0) * 10000) / 10000;
  const optP = Math.floor((optSol?.originalVariables[1] ?? 0) * 10000) / 10000;
  const totalCable = state.cable + (session.productionPlan?.cable ?? curC);
  const totalParts = state.parts + (session.productionPlan?.parts ?? curP);

  const interactiveBody = `
    <div class="subcard pressure-console">
      <div class="subcard-head">
        <strong>Ограничения и симплекс-таблица</strong>
        <span>Целевая функция Z = 5c + 4p = <b>${(5 * curC + 4 * curP).toFixed(2)}</b></span>
      </div>
      <div class="meter-grid">
        <div class="meter-row">
          <span>Лимит станка (c ≤ 1)</span>
          <div class="meter-bar"><div class="meter-fill" style="width:${Math.min(100, curC * 100)}%"></div></div>
          <strong>${curC.toFixed(2)} / 1,00</strong>
        </div>
        <div class="meter-row">
          <span>Энергия цеха (c + p ≤ ${fmt(workshopEnergy)})</span>
          <div class="meter-bar"><div class="meter-fill" style="width:${workshopEnergy > 0 ? Math.min(100, ((curC + curP) / workshopEnergy) * 100) : 0}%"></div></div>
          <strong>${(curC + curP).toFixed(2)} / ${fmt(workshopEnergy)}</strong>
        </div>
        <div class="meter-row">
          <span>Металл (2c + p ≤ ${fmt(state.metal, 1)})</span>
          <div class="meter-bar"><div class="meter-fill" style="width:${state.metal > 0 ? Math.min(100, ((2 * curC + curP) / state.metal) * 100) : 0}%"></div></div>
          <strong>${(2 * curC + curP).toFixed(2)} / ${fmt(state.metal, 1)}</strong>
        </div>
        <div class="meter-row">
          <span>Компоненты (c + 2p ≤ ${fmt(state.components, 1)})</span>
          <div class="meter-bar"><div class="meter-fill" style="width:${state.components > 0 ? Math.min(100, ((curC + 2 * curP) / state.components) * 100) : 0}%"></div></div>
          <strong>${(curC + 2 * curP).toFixed(2)} / ${fmt(state.components, 1)}</strong>
        </div>
      </div>

      ${renderSimplexTableauHtml(session, true)}

      <div class="preview-actions">
        ${
          simplexSession.status !== "optimal"
            ? `<button type="button" class="secondary-button" data-step-bottleneck>Следующий шаг pivot (шаг ${simplexSession.iteration + 1})</button>`
            : ""
        }
        <button type="button" class="primary-button" data-craft-batch="${optC.toFixed(4)}:${optP.toFixed(4)}">
          Применить оптимальный план (c=${optC.toFixed(2)}, p=${optP.toFixed(2)})
        </button>
      </div>
    </div>

    <details class="subcard">
      <summary>Задать собственный план выпуска (c, p)</summary>
      <form data-station-form="simplex-direct" class="station-form">
        ${field("Кабель c", "cable", curC.toFixed(2))}
        ${field("Детали p", "parts", curP.toFixed(2))}
        <button class="secondary-button" type="submit">Применить план выпуска</button>
      </form>
    </details>
  `;

  let manualBody = "";
  if (!session.simplexSetupConfirmed) {
    manualBody = `
      <form data-station-form="simplex-setup" class="station-form">
        <p class="form-instruction"><strong>Шаг 1 (Постановка ЛП):</strong> Укажите коэффициенты целевой функции <code>Z = w_c·c + w_p·p</code> и выберите реальные ограничения цеха.</p>
        ${field("Ценность кабеля w_c", "objC", "5")}
        ${field("Ценность деталей w_p", "objP", "4")}
        <div class="checkbox-grid">
          <label><input type="checkbox" name="c_cable" checked /> c ≤ 1 (предел станка кабеля)</label>
          <label><input type="checkbox" name="c_energy" checked /> c + p ≤ e_w (энергия цеха)</label>
          <label><input type="checkbox" name="c_metal" checked /> 2c + p ≤ M_t (металл)</label>
          <label><input type="checkbox" name="c_comp" checked /> c + 2p ≤ K_t (компоненты)</label>
          <label><input type="checkbox" name="c_water" /> W_t ≥ 1,5 (лишний параметр)</label>
        </div>
        <button type="submit" class="primary-button">Построить начальную симплекс-таблицу</button>
      </form>
    `;
  } else if (simplexSession.status !== "optimal") {
    manualBody = `
      ${renderSimplexTableauHtml(session, true)}
      <form data-station-form="simplex-pivot" class="station-form">
        <p class="form-instruction">
          <strong>Шаг 2 (Pivot):</strong> Кликните по положительному элементу таблицы (входящий столбец с минимальным отрицательным Z и минимальным отношением b/a) или введите индексы вручную (нумерация с 0).
        </p>
        ${field("Строка", "row", session.draftSimplexRow)}
        ${field("Столбец", "column", session.draftSimplexCol)}
        ${field("Разрешающий элемент", "pivot", session.draftSimplexPivot)}
        <button type="submit" class="primary-button">Выполнить шаг pivot</button>
      </form>
    `;
  } else {
    manualBody = `
      ${renderSimplexTableauHtml(session, false)}
      <form data-station-form="simplex-direct" class="station-form">
        <p class="form-instruction">
          <strong>Шаг 3 (Фиксация выпуска):</strong> Симплекс-таблица оптимальна (все оценки в строке Z неотрицательны). Подтвердите выпуск <code>c* = ${optC.toFixed(3)}</code>, <code>p* = ${optP.toFixed(3)}</code>.
        </p>
        ${field("Кабель c", "cable", optC.toFixed(3))}
        ${field("Детали p", "parts", optP.toFixed(3))}
        <button type="submit" class="primary-button">Утвердить план выпуска</button>
      </form>
    `;
  }

  return `
    <div class="station-workspace">
      ${renderModeSwitch("simplex", mode)}
      <div class="lesson-context">
        <strong>Задача 03 · Производственный цех · Энергия цеха e_w = ${fmt(workshopEnergy)}</strong>
        <p>Склад сырья: металл <b>${fmt(state.metal, 1)}</b>, компоненты <b>${fmt(state.components, 1)}</b>. Максимизируйте выпуск кабеля (c) и деталей (p) для этапа 04.</p>
      </div>

      ${mode === "interactive" ? interactiveBody : manualBody}

      <div class="${session.productionPlan ? "success-note" : "subcard"}">
        <strong>Доступно для Штаба развития (04):</strong>
        Кабель: <b>${fmt(totalCable)}</b>, детали: <b>${fmt(totalParts)}</b>
        (ремонт Б1–Б2 требует <code>1,0</code> кабеля и <code>0,5</code> деталей; инвертор — <code>0,5 / 0,5</code>; батарея — <code>0,5 / 0,7</code>).
      </div>

      ${renderFeedbackCard(fb)}

      <details class="theory-card">
        <summary>Теория: Симплекс-метод (Линейное программирование)</summary>
        <div class="theory-body">
          <p><strong>Постановка:</strong> <code>max Z(c, p) = 5c + 4p</code> при линейных ограничениях, дополненных балансовыми переменными <code>s₁…s₄ ≥ 0</code>:</p>
          <p class="formula-line">c + s₁ = 1; &nbsp; c + p + s₂ = e_w; &nbsp; 2c + p + s₃ = M_t; &nbsp; c + 2p + s₄ = K_t</p>
          <ol class="compact-list">
            <li>Выбираем входящую переменную по наиболее отрицательному коэффициенту в индексной строке Z.</li>
            <li>Проверяем тест отношений <code>min(bᵢ / aᵢₖ)</code> среди строк с <code>aᵢₖ &gt; 0</code> — это определяет выходящую строку и разрешающий элемент <code>pivot</code>.</li>
            <li>Делим ведущую строку на <code>pivot</code> и зануляем столбец, пока все оценки в строке Z не станут <code>≥ 0</code>.</li>
          </ol>
        </div>
      </details>
    </div>
  `;
}

function renderDpPanel(
  session: GameSession,
  mode: StationUiMode,
  fb: LearningFeedback,
  placedUpgrade: UpgradeId | null,
): string {
  const { dpResult, dpSession, state } = session;
  const candidates = dpResult.initialNode.candidates;
  const optimalKey = dpResult.policy[0]?.action ?? null;
  const availCable = state.cable + (session.productionPlan?.cable ?? 0);
  const availParts = state.parts + (session.productionPlan?.parts ?? 0);

  const tableRows = (["repair", "inverter", "battery", null] as const)
    .map((act) => {
      const key = act ?? "wait";
      const cand = candidates.find((c) => c.action === act);
      const def = act ? MISSION_CONFIG.upgrades[act] : null;
      const alreadyDone =
        (act === "repair" && !state.assets.branchDamaged) ||
        (act === "inverter" && state.assets.inverterUpgraded) ||
        (act === "battery" && state.assets.batteryExpanded);
      const affordable = !def || (availCable + 1e-6 >= def.cableCost && availParts + 1e-6 >= def.partsCost);
      const isBest = act === optimalKey && cand?.value !== null;
      const costText = def ? `${def.cableCost} каб. / ${def.partsCost} дет.` : "0 / 0";
      const rewardText = def ? `+${def.reward}` : "0";
      const contText = cand ? (cand.continuationValue === null ? "−∞" : fmt(cand.continuationValue, 1)) : "—";
      const totalText = cand ? (cand.value === null ? "−∞ (провал)" : fmt(cand.value, 1)) : alreadyDone ? "Выполнено" : "Недост.";

      return `<tr>
        <th>${safe(recoveryShort[key] ?? key)}${isBest ? " ★" : ""}</th>
        <td>${costText}</td>
        <td>${rewardText}</td>
        <td>${cand ? `W:${fmt(cand.nextState.water)} · C:${cand.nextState.comfort}/5` : "—"}</td>
        <td>${contText}</td>
        <td><strong class="${cand?.value === null || !affordable ? "text-danger" : isBest ? "text-ok" : ""}">${totalText}</strong></td>
      </tr>`;
    })
    .join("");

  const interactiveBody = `
    <div class="subcard">
      <div class="subcard-head">
        <strong>Таблица переходов Беллмана V_t(S) = max [ r(S, a) + V_{t+1}(S') ]</strong>
        <span>В наличии: <b>${fmt(availCable)}</b> каб., <b>${fmt(availParts)}</b> дет.</span>
      </div>
      <div class="table-scroll">
        <table class="simplex-table">
          <thead><tr><th>Проект (a)</th><th>Затраты</th><th>Награда r</th><th>След. состояние</th><th>V_{t+1}</th><th>Итого V_t</th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </div>

    <div class="choice-cards">
      ${(["repair", "inverter", "battery", null] as const)
        .map((act) => {
          const key = act ?? "wait";
          const cand = candidates.find((c) => c.action === act);
          const def = act ? MISSION_CONFIG.upgrades[act] : null;
          const alreadyDone =
            (act === "repair" && !state.assets.branchDamaged) ||
            (act === "inverter" && state.assets.inverterUpgraded) ||
            (act === "battery" && state.assets.batteryExpanded);
          const affordable = !def || (availCable + 1e-6 >= def.cableCost && availParts + 1e-6 >= def.partsCost);
          const selected = dpSession.complete && session.recoveryAction === act;
          const isBest = act === optimalKey && cand?.value !== null;
          const costText = def ? `${def.cableCost} каб., ${def.partsCost} дет.` : "без затрат";

          return `<button type="button" class="choice-card${selected ? " is-selected" : ""}" data-night-order="${key}">
            <strong>${recoveryShort[key] ?? key}${isBest ? " ★" : ""}</strong>
            <small>Цена: ${costText} ${alreadyDone ? "· уже установлено" : affordable ? "" : "· не хватает ресурсов!"}</small>
            <small style="color:${cand?.value === null ? "#e87863" : "#e2a743"};font-weight:700;">
              ${cand ? (cand.value === null ? "⚠ По прогнозу провал во 2-й смене" : `Оценка Беллмана: ${cand.value}`) : alreadyDone ? "Объект уже на карте" : "Недоступно при текущих ресурсах"}
            </small>
          </button>`;
        })
        .join("")}
    </div>
  `;

  let manualBody = "";
  if (!session.dpSetupConfirmed) {
    manualBody = `
      <form data-station-form="dp-setup" class="station-form">
        <p class="form-instruction"><strong>Шаг 1 (Постановка ДП):</strong> Подтвердите горизонт планирования и терминальную оценку состояний 2-й смены.</p>
        <label class="input-field">
          <span>Горизонт планирования</span>
          <select name="horizonRule">
            <option value="two-shifts">T = 2 смены (обратная индукция)</option>
            <option value="one-shift">Только текущая смена (без учёта завтра)</option>
          </select>
        </label>
        <label class="input-field">
          <span>Терминальная оценка V_T(S)</span>
          <select name="terminalRule">
            <option value="win-2q">2·C_жиз при выполнении цели победы, иначе −∞</option>
            <option value="always-zero">Всегда 0</option>
          </select>
        </label>
        <button type="submit" class="primary-button">Подтвердить постановку Беллмана</button>
      </form>
    `;
  } else if (!dpSession.complete) {
    const row = dpSession.rows[dpSession.rowIndex]!;
    manualBody = `
      <div class="subcard">
        <div class="subcard-head">
          <strong>Строка ${dpSession.rowIndex + 1} / ${dpSession.rows.length} (Смена ${row.stage + 1})</strong>
          <span>Состояние: W=${fmt(row.state.water)}, F=${fmt(row.state.fuel)}, C=${row.state.comfort}, ${row.state.assets.branchDamaged ? "Обрыв" : "Линия цела"}</span>
        </div>
        <div class="table-scroll">
          <table class="simplex-table">
            <thead><tr><th>Действие a</th><th>Награда r</th><th>След. состояние</th><th>V_{t+1}</th><th>r + V_{t+1}</th></tr></thead>
            <tbody>
              ${row.candidates
                .map((c) => `<tr>
                  <th>${safe(recoveryShort[c.actionKey] ?? c.actionKey)}</th>
                  <td>${c.reward}</td>
                  <td>W:${fmt(c.nextState.water)} · C:${c.nextState.comfort}</td>
                  <td>${c.continuationValue === null ? "−∞" : c.continuationValue}</td>
                  <td><strong>${c.value === null ? "−∞" : c.value}</strong></td>
                </tr>`)
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
      <form data-station-form="dp-row" class="station-form">
        <p class="form-instruction"><strong>Шаг 2 (Обратная индукция):</strong> Введите максимальное значение <code>V_t(S)</code> (оставьте пустым или <code>-inf</code>, если все ветки дают −∞) и оптимальное действие.</p>
        ${field("Значение V_t(S)", "value", "", "14")}
        <label class="input-field">
          <span>Оптимальное действие</span>
          <select name="action">
            ${row.candidateActionKeys.map((k) => `<option value="${k}">${safe(recoveryShort[k] ?? k)}</option>`).join("")}
          </select>
        </label>
        <button type="submit" class="primary-button">Записать строку Беллмана</button>
      </form>
    `;
  } else {
    manualBody = `
      <div class="subcard">
        <div class="subcard-head"><strong>Таблица Беллмана заполнена</strong><span>Выберите проект для этой смены</span></div>
        <div class="choice-cards">
          ${(["repair", "inverter", "battery", null] as const)
            .map((act) => {
              const key = act ?? "wait";
              const selected = session.recoveryAction === act;
              return `<button type="button" class="choice-card${selected ? " is-selected" : ""}" data-select-recovery="${key}">
                <strong>${recoveryShort[key] ?? key}${act === optimalKey ? " ★" : ""}</strong>
              </button>`;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  const selectedUpgrade = dpSession.complete ? session.recoveryAction : null;
  const isPlacedOnMap = selectedUpgrade !== null && placedUpgrade === selectedUpgrade;

  return `
    <div class="station-workspace">
      ${renderModeSwitch("dp", mode)}
      <div class="lesson-context">
        <strong>Задача 04 · Штаб развития и прогноз погоды</strong>
        <p>В Смене 2 солнечная генерация упадёт до <b>0,5</b>. Выберите проект развития на горизонте 2 смен и разместите его на строительной площадке 2D-карты.</p>
      </div>

      ${mode === "interactive" ? interactiveBody : manualBody}

      ${
        selectedUpgrade !== null
          ? `<div class="${isPlacedOnMap ? "success-note" : "subcard placement-callout"}">
              <div class="subcard-head">
                <strong>Строительная площадка 2D-карты</strong>
                <span>${isPlacedOnMap ? "✓ Объект установлен на карту" : "Требуется установка на слот"}</span>
              </div>
              <p class="muted-small">
                ${
                  isPlacedOnMap
                    ? `Объект <b>«${safe(MISSION_CONFIG.upgrades[selectedUpgrade].name)}»</b> смонтирован на строительной площадке и начнёт работу со следующей смены.`
                    : `Нажмите кнопку ниже, чтобы выбрать подсвеченную площадку на 2D-карте и подвести линию к объекту <b>«${safe(MISSION_CONFIG.upgrades[selectedUpgrade].name)}»</b>.`
                }
              </p>
              <div class="preview-actions">
                <button type="button" class="primary-button" data-start-placement="${selectedUpgrade}">
                  ${isPlacedOnMap ? "📍 Посмотреть площадку на карте" : "📍 Разместить на площадке 2D-карты"}
                </button>
              </div>
            </div>`
          : `<div class="${dpSession.complete ? "success-note" : "subcard"}">
              <strong>Влияние на Смену 2:</strong>
              ${
                dpSession.complete
                  ? `Строительство отложено — кабель и детали сохранены в резерв на Смену 2.`
                  : `Выберите строительный проект (или заполните таблицу Беллмана) для фиксации плана развития.`
              }
            </div>`
      }

      ${renderFeedbackCard(fb)}

      <details class="theory-card">
        <summary>Теория: Динамическое программирование (уравнение Беллмана)</summary>
        <div class="theory-body">
          <p><strong>Уравнение Беллмана (обратная индукция):</strong></p>
          <p class="formula-line">V_t(S) = max_{a ∈ U(S)} [ r(S, a) + V_{t+1}(T(S, a)) ]</p>
          <ol class="compact-list">
            <li>Терминальная оценка <code>V_T(S)</code> равна <code>2·C_жиз</code>, если ответвление восстановлено и запитано, вода <code>≥ 1,5</code> и комфорт <code>≥ 3</code>; иначе <code>−∞</code>.</li>
            <li>Переход <code>T(S, a)</code> моделирует смену через солверы 01–03 и применяет эффект постройки на следующую смену (инвертор +0,5 солнца, батарея +1,0 ёмкости и ±0,8 лимит, ремонт снимает обрыв).</li>
          </ol>
        </div>
      </details>
    </div>
  `;
}

const stationMeta: Record<StationId, { title: string; subtitle: string }> = {
  diesel: { title: "01 · Дизель-генератор и накопитель", subtitle: "Метод ломаных (Пиявского–Шуберта)" },
  lagrange: { title: "02 · Энергосеть и подстанция", subtitle: "Множители Лагранжа и условия ККТ" },
  simplex: { title: "03 · Производственный цех", subtitle: "Симплекс-метод линейного программирования" },
  dp: { title: "04 · Штаб развития", subtitle: "Динамическое программирование (уравнение Беллмана)" },
};

export function renderStationModal(
  session: GameSession,
  modal: ModalMode,
  stationModes: Record<StationId, StationUiMode> = {
    diesel: "interactive",
    lagrange: "interactive",
    simplex: "interactive",
    dp: "interactive",
  },
  stationFeedbacks: Partial<Record<StationId, LearningFeedback>> = {},
  placedUpgrade: UpgradeId | null = null,
): string {
  if (!modal) return "";

  if (modal === "preview") {
    return `
      <div class="modal-backdrop" data-close-modal>
        <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="Предпросмотр и применение плана смены">
          <header class="modal-header">
            <div>
              <p class="eyebrow">СВОДКА ДИСПЕТЧЕРА</p>
              <h2>Прогноз и итоги смены ${session.state.completedShifts + 1}</h2>
            </div>
            <button type="button" class="icon-close" data-close-modal aria-label="Закрыть окно">✕</button>
          </header>
          <div class="modal-body">
            ${renderPreviewPanel(session, placedUpgrade)}
          </div>
        </section>
      </div>
    `;
  }

  const meta = stationMeta[modal];
  const mode = stationModes[modal];
  const fb: LearningFeedback = stationFeedbacks[modal] ?? {
    kind: "accepted",
    title: meta.title,
    message: "Ознакомьтесь с ограничениями и выполните расчёт для текущей смены.",
    revealsAnswer: false,
  };
  const body =
    modal === "diesel"
      ? renderDieselPanel(session, mode, fb)
      : modal === "lagrange"
        ? renderLagrangePanel(session, mode, fb)
        : modal === "simplex"
          ? renderSimplexPanel(session, mode, fb)
          : renderDpPanel(session, mode, fb, placedUpgrade);

  return `
    <div class="modal-backdrop" data-close-modal>
      <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="${meta.title}">
        <header class="modal-header">
          <div>
            <p class="eyebrow">${meta.subtitle}</p>
            <h2>${meta.title}</h2>
          </div>
          <button type="button" class="icon-close" data-close-modal aria-label="Закрыть окно">✕</button>
        </header>
        <div class="modal-body">
          ${body}
        </div>
      </section>
    </div>
  `;
}

function renderPreviewPanel(session: GameSession, placedUpgrade: UpgradeId | null): string {
  const preview = session.shiftPreview;
  const needsPlacement =
    session.dpSession.complete &&
    session.recoveryAction !== null &&
    placedUpgrade !== session.recoveryAction;

  if (preview) {
    const ledger = preview.resourceLedger;
    const names: Record<string, string> = {
      fuel: "Топливо",
      water: "Вода",
      metal: "Металл",
      components: "Компоненты",
      cable: "Кабель",
      parts: "Запчасти",
      batteryCharge: "Батарея",
    };
    const steps: Array<{ tag: string; text: string }> = [
      { tag: "01 Ломаные → Бюджет", text: preview.causalNotes[0] ?? "" },
      { tag: "01+02 Баланс энергии", text: preview.causalNotes[1] ?? "" },
      { tag: "02 ККТ → Вода и Цех", text: `${preview.causalNotes[2] ?? ""} ${preview.causalNotes[3] ?? ""}` },
      { tag: "04 Беллман → Смена 2", text: preview.causalNotes[4] ?? "" },
    ];
    return `
      <section class="panel preview-panel">
        <div class="section-heading">
          <div>
            <p class="eyebrow">ЧТО ИЗМЕНИЛОСЬ ПОСЛЕ ВАШИХ РЕШЕНИЙ · СМЕНА ${preview.shiftNumber}</p>
            <h2>${preview.canApply ? "План смены допустим" : "План нарушает ограничения"}</h2>
          </div>
          <span class="status-pill">${preview.status.kind === "won" ? "ПОБЕДА" : preview.status.kind === "lost" ? "УГРОЗА ПРОВАЛА" : "ДОПУСТИМО"}</span>
        </div>
        ${preview.errors.length ? `<ul class="feedback-box fb-error">${preview.errors.map((e) => `<li>${safe(e)}</li>`).join("")}</ul>` : ""}
        ${preview.warnings.length ? `<ul class="feedback-box fb-warn">${preview.warnings.map((w) => `<li>${safe(w)}</li>`).join("")}</ul>` : ""}
        ${
          needsPlacement && session.recoveryAction
            ? `<div class="feedback-box fb-warn">
                <div class="feedback-head"><strong>Объект не размещён на 2D-карте</strong></div>
                <p>Вы выбрали проект «${safe(MISSION_CONFIG.upgrades[session.recoveryAction].name)}», но ещё не поставили его на строительную площадку карты.</p>
                <div class="preview-actions" style="margin-top:8px;">
                  <button type="button" class="primary-button" data-start-placement="${session.recoveryAction}">📍 Разместить на площадке 2D-карты</button>
                </div>
              </div>`
            : ""
        }
        <div class="causal-grid">
          ${steps
            .map(
              (s) => `<div>
                <span class="causal-tag">${safe(s.tag)}</span>
                <span>${safe(s.text)}</span>
              </div>`,
            )
            .join("")}
        </div>
        ${
          ledger
            ? `<div class="table-scroll">
                <table class="simplex-table">
                  <thead><tr><th>Ресурс</th><th>Было</th><th>Приход</th><th>Расход</th><th>Станет</th></tr></thead>
                  <tbody>
                    ${Object.entries(ledger)
                      .map(
                        ([key, entry]) =>
                          `<tr><th>${names[key] ?? key}</th><td>${entry.before.toFixed(2)}</td><td>+${entry.added.toFixed(2)}</td><td>−${entry.spent.toFixed(2)}</td><td><strong>${entry.after.toFixed(2)}</strong></td></tr>`,
                      )
                      .join("")}
                  </tbody>
                </table>
              </div>`
            : ""
        }
        <div class="preview-actions">
          ${
            preview.canApply
              ? `<button type="button" class="primary-button" data-game-action="commit-shift" ${needsPlacement ? "disabled" : ""}>Применить план и завершить смену ${preview.shiftNumber}</button>`
              : ""
          }
          <button type="button" class="secondary-button" data-game-action="edit-shift">Вернуться к карте</button>
        </div>
      </section>
    `;
  }

  const ready = collectShiftDecisions(session) !== null;
  const doneCount = [
    getActiveDieselLoad(session) !== null,
    session.lagrangeSession.phase === "complete",
    session.productionPlan !== null,
    session.dpSession.complete,
  ].filter(Boolean).length;

  const event = getShiftEvent(session.state.completedShifts, MISSION_CONFIG);

  return `
    <section class="panel preview-panel">
      <div class="section-heading">
        <div>
          <p class="eyebrow">СМЕНА ${event.shiftNumber}</p>
          <h2>${ready ? "Все 4 станции рассчитаны" : `Рассчитано станций: ${doneCount} / 4`}</h2>
        </div>
        <button type="button" class="primary-button" data-game-action="preview-shift" ${ready ? "" : "disabled"}>
          Рассчитать итог смены
        </button>
      </div>
      ${
        needsPlacement && session.recoveryAction
          ? `<div class="feedback-box fb-warn">
              <p>Не забудьте установить выбранный объект «${safe(MISSION_CONFIG.upgrades[session.recoveryAction].name)}» на строительную площадку 2D-карты.</p>
              <div class="preview-actions" style="margin-top:8px;">
                <button type="button" class="primary-button" data-start-placement="${session.recoveryAction}">📍 Разместить на площадке 2D-карты</button>
              </div>
            </div>`
          : `<p class="muted-small">Завершите расчёт в окнах 01 → 02 → 03 → 04, чтобы проверить баланс ресурсов и перейти к следующей смене.</p>`
      }
    </section>
  `;
}
