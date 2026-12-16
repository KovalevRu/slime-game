import { getLowerEnvelopeAt } from "../algorithms/index.ts";
import {
  getActiveDieselLoad,
  getEffectiveEnergyBudget,
  getSessionConfig,
  getWorkshopEnergyForSimplex,
  type GameSession,
  type StationId,
} from "../app/session.ts";
import { getEnduranceShiftConfig } from "../domain/events.ts";
import { ENDURANCE_FORECAST_LENGTH, FIELD_REPAIR_COST, getEnduranceDelivery, getShiftEvent } from "../domain/mission.ts";
import {
  REPAIRABLE_ASSET_LABELS,
  getBatteryRateLimit,
  getCableMaxLimit,
  getDamagedAssetKeys,
  getEffectivePumpYield,
  getEnergyCaps,
  getPassiveWaterBonus,
  getSolarEnergy,
} from "../domain/model.ts";
import type { LineSwitchId, UpgradeId } from "../domain/types.ts";
import type { LearningFeedback } from "../learning/index.ts";

export type ModalMode = StationId | null;

function safe(value: string): string {
  return value.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

function fmt(value: number, digits = 2): string {
  return value.toFixed(digits).replace(".", ",");
}

function fmtFloor(value: number, digits = 3): string {
  const factor = 10 ** digits;
  const floored = Math.floor((value + 1e-9) * factor) / factor;
  return floored.toFixed(digits).replace(".", ",");
}

const recoveryShort: Record<string, string> = {
  repair: "Ремонт линии Б1–Б2",
  inverter: "Солнечный инверторный блок",
  battery: "Аккумуляторный модуль",
  greenhouse: "Автономная теплица (+цех/+вода)",
  purifier: "Водоочиститель (+вода/+КПД)",
  wait: "Отложить строительство",
};

function field(label: string, name: string, value = "", placeholder = ""): string {
  return `<label class="input-field">
    <span>${label}</span>
    <input name="${name}" type="text" value="${safe(value)}" placeholder="${safe(placeholder)}" autocomplete="off" />
  </label>`;
}

function renderResetToolbar(): string {
  return `
    <div class="station-toolbar">
      <div class="toolbar-actions">
        <button type="button" class="chip-button" data-game-action="reset-station">Сбросить</button>
      </div>
    </div>
  `;
}

function renderWaveContextBox(session: GameSession, station: StationId): string {
  const { sessionWave, surgeEvent } = session.waveState;
  const stale = session.staleStations[station];
  return `
    <div class="subcard wave-context-card">
      <div class="subcard-head">
        <strong>🌊 Обстановка: ${safe(sessionWave.title)}</strong>
        <span>${surgeEvent ? `⚡ Кризис: ${safe(surgeEvent.tag)}` : safe(sessionWave.tag)}</span>
      </div>
      <p class="muted-small">${safe(sessionWave.description)}</p>
      ${
        surgeEvent
          ? `<p class="muted-small" style="color:#ffd27e;margin-top:4px;"><b>⚡ Новая вводная на лету:</b> ${safe(surgeEvent.description)}</p>`
          : ""
      }
      ${
        stale
          ? `<p class="muted-small" style="color:#ffbe80;margin-top:4px;">↻ Условия изменились после последнего ввода — пересчитайте станцию под новые параметры.</p>`
          : ""
      }
    </div>
  `;
}

function renderNeutralStatusCard(fb: LearningFeedback): string {
  return `
    <div class="feedback-box fb-ok" role="status" aria-live="polite">
      <div class="feedback-head"><strong>${safe(fb.title)}</strong></div>
      <p>${safe(fb.message)}</p>
    </div>`;
}

function renderDamagedRepairSubcard(session: GameSession): string {
  const damaged = getDamagedAssetKeys(session.state);
  if (damaged.length === 0) return "";
  return `
    <div class="subcard fault-repair-card">
      <div class="subcard-head">
        <strong>🔧 Повреждённые узлы после прошлой смены</strong>
        <span>Аварийный ремонт: ${fmt(FIELD_REPAIR_COST.cable, 1)} каб. + ${fmt(FIELD_REPAIR_COST.parts, 1)} дет. за узел (склад: ${fmt(session.state.cable)} / ${fmt(session.state.parts)})</span>
      </div>
      <div class="pill-row">
        ${damaged
          .map(
            (key) =>
              `<button type="button" class="chip-button" data-repair-asset="${key}">Починить: ${safe(REPAIRABLE_ASSET_LABELS[key])}</button>`,
          )
          .join("")}
      </div>
    </div>
  `;
}

function renderBatteryControls(session: GameSession): string {
  const limit = getBatteryRateLimit(session.state);
  const charge = session.state.batteryCharge;
  const cap = session.state.batteryCapacity;
  return `
    <div class="subcard">
      <div class="subcard-head">
        <strong>Накопитель энергии (ΔB)</strong>
        <span>${session.batteryConfirmed ? `Задано ΔB = ${fmt(session.batteryDelta)}` : "Ввод параметра"}</span>
      </div>
      <p class="muted-small">
        Текущий заряд <b>B = ${fmt(charge)}</b>, ёмкость <b>B_max = ${fmt(cap)}</b>, номинал скорости за смену <b>±${fmt(limit)}</b>.
        <code>ΔB &gt; 0</code> — заряд из сети, <code>ΔB &lt; 0</code> — разряд в сеть, <code>0</code> — резерв.
      </p>
      <form data-station-form="battery-delta" class="station-form">
        ${field("Изменение заряда ΔB", "deltaB", session.batteryConfirmed ? String(session.batteryDelta) : "")}
        <button type="submit" class="primary-button">Зафиксировать ΔB</button>
      </form>
    </div>
  `;
}

function renderDieselPlotSvg(session: GameSession): string {
  const { dieselSession } = session;
  const lo = dieselSession.interval.lower;
  const hi = Math.max(lo + 0.01, dieselSession.interval.upper);
  const hasSamples = dieselSession.samples.length > 0;

  const plotPoints = Array.from({ length: 61 }, (_, idx) => {
    const x = lo + ((hi - lo) * idx) / 60;
    const l = hasSamples
      ? getLowerEnvelopeAt(dieselSession.samples, dieselSession.lipschitzBound, x)
      : 0;
    return { x, l };
  });
  const sampleVals = dieselSession.samples.map((s) => s.value);
  const yVals = hasSamples ? [...plotPoints.map((pt) => pt.l), ...sampleVals] : [0, 1];
  const minY = Math.min(...yVals);
  const maxY = Math.max(...yVals);
  const spanY = Math.max(0.05, maxY - minY);
  const px = (x: number) => 36 + ((x - lo) / (hi - lo)) * 568;
  const py = (y: number) => 148 - ((y - minY) / spanY) * 112;

  const lowerPath = hasSamples
    ? plotPoints.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)},${py(p.l).toFixed(1)}`).join(" ")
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
    <svg class="lesson-plot" viewBox="0 0 640 180" role="img" aria-label="График замеров и нижней ломаной">
      ${gridLines}
      <path d="M36 148H604M36 24V148" stroke="#5b5344" fill="none" />
      ${lowerPath ? `<path d="${lowerPath}" fill="none" stroke="#e2a743" stroke-width="1.8" stroke-dasharray="5 4" />` : ""}
      ${dieselSession.samples
        .map(
          (s) =>
            `<circle cx="${px(s.x).toFixed(1)}" cy="${py(s.value).toFixed(1)}" r="4.5" fill="#e2a743" stroke="#141310" stroke-width="1.3">
              <title>x=${s.x.toFixed(3)}, C=${s.value.toFixed(4)}</title>
            </circle>`,
        )
        .join("")}
      <text x="42" y="16" fill="#9bc284" font-size="10">Замеренные точки (xᵢ, C(xᵢ))</text>
      <text x="430" y="16" fill="#e2a743" font-size="10">Нижняя ломаная ℓ(x)</text>
    </svg>
  `;
}

function renderDieselPanel(session: GameSession, fb: LearningFeedback): string {
  const { state, dieselSession } = session;
  const cfg = getSessionConfig(session);
  const solar = getSolarEnergy(state, cfg);
  const shiftEvent = getShiftEvent(state.completedShifts, cfg);
  const activeLoad = getActiveDieselLoad(session);
  const budget = getEffectiveEnergyBudget(session);

  const lo = dieselSession.interval.lower;
  const hi = dieselSession.interval.upper;
  const gapText = Number.isFinite(dieselSession.optimalityGap) ? fmt(dieselSession.optimalityGap, 4) : "—";

  const sortedSamples = [...dieselSession.samples].sort((a, b) => a.x - b.x);
  const samplesTable =
    sortedSamples.length > 0
      ? `<div class="subcard">
          <div class="subcard-head">
            <strong>Выполненные замеры (${sortedSamples.length})</strong>
            <span>Текущий минимум замеров: ${dieselSession.best ? `C(${dieselSession.best.x.toFixed(3)}) = ${dieselSession.best.value.toFixed(4)}` : "—"}</span>
          </div>
          <div class="table-scroll">
            <table class="simplex-table">
              <thead><tr><th>#</th><th>Точка xᵢ</th><th>Значение C(xᵢ)</th><th>Выработка E</th><th>Расход F</th></tr></thead>
              <tbody>
                ${sortedSamples
                  .map(
                    (s, idx) =>
                      `<tr><th>${idx + 1}</th><td>${s.x.toFixed(4)}</td><td>${s.value.toFixed(4)}</td><td>${(2 + 8 * s.x).toFixed(2)}</td><td>${(0.2 + 0.8 * s.x).toFixed(2)}</td></tr>`,
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`
      : "";

  const body = !session.dieselSetupConfirmed
    ? `
      <form data-station-form="diesel-params" class="station-form">
        <p class="form-instruction">
          <strong>Шаг 1 (Постановка):</strong> Задайте интервал поиска <code>[x_min; x_max]</code>, оценку Липшица <code>L</code> и точность <code>ε</code> по исходным данным генератора.
        </p>
        ${field("Нижняя граница x_min", "lower", "")}
        ${field("Верхняя граница x_max", "upper", "")}
        ${field("Константа Липшица L", "lipschitz", "")}
        ${field("Точность ε", "epsilon", "")}
        <button type="submit" class="primary-button">Подтвердить параметры поиска</button>
      </form>
    `
    : `
      ${renderDieselPlotSvg(session)}
      <div class="algorithm-status">
        <span>Интервал: [${lo.toFixed(2)}; ${hi.toFixed(3)}] · L = ${dieselSession.lipschitzBound}</span>
        <span>Разрыв: <b>${gapText}</b> (цель ≤ ${dieselSession.tolerance})</span>
        <strong>${dieselSession.status === "converged" ? "✓ Поиск сошёлся" : "Журнал замеров"}</strong>
      </div>
      ${samplesTable}
      <div class="two-col-forms">
        <form data-station-form="diesel-sample" class="station-form">
          <p class="form-instruction">
            <strong>Шаг 2 (Метод ломаных):</strong> Точка <code>x</code> и вычисленное вами <code>C(x)</code>.
          </p>
          ${field("Точка замера x", "x", "")}
          ${field("Значение C(x)", "value", "")}
          <button type="submit" class="primary-button">Добавить замер</button>
        </form>
        <form data-station-form="diesel-suboptimal" class="station-form">
          <p class="form-instruction">
            <strong>Рабочая нагрузка дизеля x</strong> · <span>${activeLoad !== null ? `активно x = ${activeLoad.toFixed(4)}` : "из замера или ввода"}</span>
          </p>
          ${field("Задать рабочую нагрузку x", "x", session.dieselSuboptimalLoad !== null ? String(session.dieselSuboptimalLoad) : "")}
          <button type="submit" class="secondary-button">Утвердить x</button>
        </form>
      </div>
    `;

  return `
    <div class="station-workspace">
      ${renderResetToolbar()}
      ${renderWaveContextBox(session, "diesel")}
      ${renderDamagedRepairSubcard(session)}
      <div class="lesson-context">
        <strong>Задача 01 · Дизель-генератор и накопитель</strong>
        <p>Запас топлива: <b>F = ${fmtFloor(state.fuel, 4)}</b>. Расход дизеля: <code>0,2 + 0,8x</code>, выработка: <code>E_diesel(x) = 2 + 8x</code> (предельная нагрузка <code>0 ≤ x ≤ ${cfg.diesel.maxLoad.toFixed(2)}</code>). Солнечная генерация смены: <b>+${fmt(solar)}</b>, расход воды: <b>${fmt(shiftEvent.waterDemand)}</b>.</p>
        <p>Функция потерь: <code>C(x) = (x − 0,7)² + 0,4x + 0,03·sin(6πx)</code>, оценка Липшица <code>|C'(x)| ≤ ${fmt(cfg.diesel.minLipschitzBound, 1)}</code>, точность <code>ε = 0,05</code>.</p>
      </div>

      ${body}

      <div class="two-col-forms">
        ${renderBatteryControls(session)}
        <div class="subcard">
          <div class="subcard-head">
            <strong>Итоговые параметры для сети (02)</strong>
            <span>Бюджет E = <b>${fmtFloor(budget, 3)}</b></span>
          </div>
          <p class="muted-small">
            Нагрузка дизеля: <b>x = ${activeLoad !== null ? activeLoad.toFixed(3) : "0,000"}</b><br/>
            Режим батареи: <b>ΔB = ${fmt(session.batteryConfirmed ? session.batteryDelta : 0)}</b>
          </p>
        </div>
      </div>

      ${renderNeutralStatusCard(fb)}

      <details class="theory-card">
        <summary>Теория: Метод ломаных (Пиявского–Шуберта)</summary>
        <div class="theory-body">
          <p><strong>Постановка:</strong> минимизировать функцию <code>C(x)</code> на отрезке <code>[a; b]</code> при известной константе Липшица <code>L</code> (<code>|C'(x)| ≤ L</code>).</p>
          <ol class="compact-list">
            <li>Для каждой замеренной точки <code>xᵢ</code> строятся два луча конуса снизу: <code>C(xᵢ) − L|x − xᵢ|</code>.</li>
            <li>Верхняя огибающая всех конусов образует нижнюю ломаную <code>ℓ(x) = maxᵢ (C(xᵢ) − L|x − xᵢ|)</code>.</li>
            <li>Минимум ломаной на отрезке между соседними точками <code>[xᵢ; xⱼ]</code> достигается в точке <code>x* = (xᵢ + xⱼ)/2 − (C(xⱼ) − C(xᵢ)) / (2L)</code> с высотой <code>ℓ(x*) = (C(xᵢ) + C(xⱼ))/2 − L(xⱼ − xᵢ)/2</code>.</li>
            <li>Следующий замер выполняется в глобальном минимуме <code>ℓ(x)</code> до тех пор, пока <code>minᵢ C(xᵢ) − min ℓ(x) ≤ ε</code>.</li>
          </ol>
        </div>
      </details>
    </div>
  `;
}

function renderLagrangePanel(session: GameSession, fb: LearningFeedback): string {
  const { switches, state, lagrangeSession } = session;
  const cfg = getSessionConfig(session);
  const weights = cfg.lagrange.weights;
  const baseCaps = cfg.lagrange.caps;
  const labels = session.waveState.consumerLabels;
  const caps = getEnergyCaps(switches, cfg, state);
  const pumpYield = getEffectivePumpYield(state, cfg);
  const passiveWater = getPassiveWaterBonus(state, cfg);
  const shiftEvent = getShiftEvent(state.completedShifts, cfg);
  const budget = getEffectiveEnergyBudget(session);
  const applied = session.allocation;

  const switchItems: Array<{ id: LineSwitchId; label: string; capText: string }> = [
    { id: "residential", label: labels[0], capText: `до ${fmt(baseCaps[0], 1)}` },
    { id: "branch", label: "Блоки Б1–Б2", capText: state.assets.branchDamaged ? "обрыв" : "свет блокам" },
    { id: "pump", label: labels[1], capText: `до ${fmt(baseCaps[1], 1)}` },
    { id: "workshop", label: labels[2], capText: `до ${fmt(baseCaps[2], 1)}` },
  ];

  const switchGridHtml = `
    <div class="subcard">
      <div class="subcard-head"><strong>Выключатели линий</strong><span>Управление подачей на линии</span></div>
      <div class="switch-grid">
        ${switchItems
          .map((item) => {
            const on = switches[item.id];
            return `<button type="button" class="switch-tile ${on ? "is-on" : "is-off"}" data-toggle-switch="${item.id}">
              <strong>${item.label}</strong>
              <small>${item.capText} · ${on ? "ВКЛ" : "ВЫКЛ"}</small>
            </button>`;
          })
          .join("")}
      </div>
    </div>
  `;

  let phaseForm = "";
  if (lagrangeSession.phase === "lagrangian") {
    phaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 1/4 (Функция Лагранжа):</strong> Составьте функцию Лагранжа для задачи <code>max U(e)</code> при ограничении <code>e_r + e_p + e_w ≤ E</code>.</p>
        <label class="input-field">
          <span>Знак перед λ</span>
          <select name="sign">
            <option value="">— Выберите —</option>
            <option value="minus">− λ</option>
            <option value="plus">+ λ</option>
          </select>
        </label>
        <label class="input-field">
          <span>Выражение ограничения</span>
          <select name="constraint">
            <option value="">— Выберите —</option>
            <option value="sum-minus-energy">(e_r + e_p + e_w − E)</option>
            <option value="energy-minus-sum">(E − e_r − e_p − e_w)</option>
          </select>
        </label>
        <button type="submit" class="primary-button">Записать функцию Лагранжа</button>
      </form>
    `;
  } else if (lagrangeSession.phase === "derivatives") {
    phaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 2/4 (Стационарность):</strong> Укажите веса <code>w_r, w_p, w_w</code> и параметры производной <code>∂L/∂eᵢ = wᵢ / (a + eᵢ)^k − m·λ = 0</code>.</p>
        ${field("Веса w_r, w_p, w_w (через запятую)", "numerators", "")}
        ${field("Сдвиг в знаменателе a", "offset", "")}
        ${field("Степень знаменателя k", "power", "")}
        ${field("Коэффициент m при λ", "coefficient", "")}
        <button type="submit" class="primary-button">Записать стационарность</button>
      </form>
    `;
  } else if (lagrangeSession.phase === "lambda") {
    phaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 3/4 (Множитель λ):</strong> Вычислите множитель <code>λ</code> при бюджете <code>E = ${fmtFloor(budget, 3)}</code> и текущих пределах <code>cᵢ</code>.</p>
        ${field("Множитель λ", "lambda", "")}
        <button type="submit" class="primary-button">Записать λ</button>
      </form>
    `;
  } else if (lagrangeSession.phase === "allocation") {
    phaseForm = `
      <form data-station-form="lagrange-step" class="station-form">
        <p class="form-instruction"><strong>Шаг 4/4 (Распределение энергии):</strong> Введите потоки <code>(e_r, e_p, e_w)</code> для жилого сектора, насоса и цеха.</p>
        ${field("Дома e_r", "residential", "")}
        ${field("Насос e_p", "pump", "")}
        ${field("Цех e_w", "workshop", "")}
        <button type="submit" class="primary-button">Зафиксировать распределение</button>
      </form>
    `;
  } else {
    const r = applied?.residential ?? 0;
    const p = applied?.pump ?? 0;
    const w = applied?.workshop ?? 0;
    const uDone =
      r > -1 && p > -1 && w > -1
        ? (weights[0] * Math.log1p(r) + weights[1] * Math.log1p(p) + weights[2] * Math.log1p(w)).toFixed(2)
        : "—";
    phaseForm = `
      <div class="subcard">
        <div class="subcard-head">
          <strong>Распределение энергии выставлено</strong>
          <span>Σe = ${fmt(r + p + w)} / ${fmtFloor(budget, 3)} · U(e) = ${uDone}</span>
        </div>
        <ol class="compact-list">
          <li>${safe(labels[0])}: <b>e_r = ${fmt(r)}</b> (лимит ${caps.residential}).</li>
          <li>${safe(labels[1])}: <b>e_p = ${fmt(p)}</b> (лимит ${caps.pump}).</li>
          <li>${safe(labels[2])} (03): <b>e_w = ${fmt(w)}</b> (лимит ${caps.workshop}).</li>
        </ol>
        <div class="preview-actions">
          <button type="button" class="secondary-button" data-game-action="reset-station">Пересчитать шаги</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="station-workspace">
      ${renderResetToolbar()}
      ${renderWaveContextBox(session, "lagrange")}
      ${renderDamagedRepairSubcard(session)}
      <div class="lesson-context">
        <strong>Задача 02 · Энергосеть и подстанция · Расчётный бюджет E = ${fmtFloor(budget, 3)}</strong>
        <p>Целевая функция полезности: <code>U(e) = ${weights[0]}·ln(1 + e_r) + ${weights[1]}·ln(1 + e_p) + ${weights[2]}·ln(1 + e_w)</code>.</p>
        <p>Активные характеристики линий: ${safe(labels[0])} <code>w_r = ${weights[0]}, 0 ≤ e_r ≤ ${caps.residential}</code> (комфорт ≥ 3); ${safe(labels[1])} <code>w_p = ${weights[1]}, 0 ≤ e_p ≤ ${caps.pump}</code> (+${fmt(pumpYield)} воды за 1 ед.${passiveWater > 0 ? `, бонус построек +${fmt(passiveWater)}` : ""}, расход <b>${fmt(shiftEvent.waterDemand)}</b>); ${safe(labels[2])} <code>w_w = ${weights[2]}, 0 ≤ e_w ≤ ${caps.workshop}</code>.</p>
      </div>

      ${switchGridHtml}

      ${phaseForm}

      <details class="subcard">
        <summary>Быстрый ручной ввод потоков (e_r, e_p, e_w)</summary>
        <form data-station-form="lagrange-direct" class="station-form">
          ${field("Дома e_r", "residential", applied ? String(applied.residential) : "")}
          ${field("Насос e_p", "pump", applied ? String(applied.pump) : "")}
          ${field("Цех e_w", "workshop", applied ? String(applied.workshop) : "")}
          <button class="secondary-button" type="submit">Применить потоки</button>
        </form>
      </details>

      ${renderNeutralStatusCard(fb)}

      <details class="theory-card">
        <summary>Теория: Множители Лагранжа и условия ККТ</summary>
        <div class="theory-body">
          <p><strong>Постановка:</strong> максимизировать вогнутую функцию <code>U(e) = Σ wᵢ·ln(1 + eᵢ)</code> при бюджетном ограничении <code>Σeᵢ ≤ E</code> и коробочных ограничениях <code>0 ≤ eᵢ ≤ cᵢ</code>.</p>
          <ol class="compact-list">
            <li>Записывается функция Лагранжа <code>L(e, λ) = U(e) − λ(Σeᵢ − E)</code> с множителем <code>λ ≥ 0</code>.</li>
            <li>По условиям Каруша–Куна–Таккера доля равна <code>eᵢ*(λ) = clip(wᵢ/λ − 1, 0, cᵢ)</code>.</li>
            <li>Если <code>Σcᵢ ≤ E</code>, активные ветки насыщаются до максимумов <code>cᵢ</code> и <code>λ = 0</code>; иначе <code>λ &gt; 0</code> подбирается из <code>Σeᵢ*(λ) = E</code>.</li>
          </ol>
        </div>
      </details>
    </div>
  `;
}

function renderSimplexTableauHtml(session: GameSession): string {
  const { simplexSession } = session;
  const { tableau, variableNames, basis } = simplexSession;
  if (tableau.length === 0) return "";

  const cols = variableNames.length;

  return `
    <div class="table-scroll">
      <table class="simplex-table" aria-label="Симплекс-таблица">
        <thead>
          <tr>
            <th>Базис</th>
            ${variableNames.map((v, cIdx) => `<th>[${cIdx}] ${safe(v)}</th>`).join("")}
            <th>b</th>
          </tr>
        </thead>
        <tbody>
          ${tableau
            .map((row, rIdx) => {
              const isZ = rIdx === tableau.length - 1;
              const basisName = isZ ? "Z" : `[${rIdx}] ${variableNames[basis[rIdx]!] ?? "—"}`;
              const rhs = row[cols] ?? 0;

              return `<tr>
                <th>${safe(basisName)}</th>
                ${row
                  .slice(0, cols)
                  .map((val) => `<td>${val.toFixed(3)}</td>`)
                  .join("")}
                <td><strong>${isZ ? rhs.toFixed(3) : (Math.floor((rhs + 1e-9) * 1000) / 1000).toFixed(3)}</strong></td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderSimplexPanel(session: GameSession, fb: LearningFeedback): string {
  const { simplexSession, state } = session;
  const cfg = getSessionConfig(session);
  const shiftEvent = getShiftEvent(state.completedShifts, cfg);
  const workshopEnergy = getWorkshopEnergyForSimplex(session);
  const totalCable = state.cable + (session.productionPlan?.cable ?? 0);
  const totalParts = state.parts + (session.productionPlan?.parts ?? 0);

  const step1Form = `
    <form data-station-form="simplex-setup" class="station-form">
      <p class="form-instruction"><strong>Шаг 1 (Постановка ЛП):</strong> Задайте коэффициенты целевой функции <code>Z = w_c·c + w_p·p</code> и выберите ограничения для таблицы цеха.</p>
      ${field("Ценность кабеля w_c", "objC", "")}
      ${field("Ценность деталей w_p", "objP", "")}
      <div class="checkbox-grid">
        <label><input type="checkbox" name="c_cable" /> c ≤ ${fmt(cfg.production.cableMax, 1)} (предел станка кабеля)</label>
        <label><input type="checkbox" name="c_energy" /> c + p ≤ e_w (энергия цеха)</label>
        <label><input type="checkbox" name="c_metal" /> 2c + p ≤ M_t (расход металла)</label>
        <label><input type="checkbox" name="c_comp" /> c + 2p ≤ K_t (расход компонентов)</label>
        <label><input type="checkbox" name="c_water" /> W_t ≥ 1,5 (минимальный остаток воды)</label>
      </div>
      <button type="submit" class="primary-button">Построить симплекс-таблицу</button>
    </form>
  `;

  const pivotCard =
    session.simplexSetupConfirmed && simplexSession.status !== "optimal"
      ? `
      ${renderSimplexTableauHtml(session)}
      <form data-station-form="simplex-pivot" class="station-form">
        <p class="form-instruction">
          <strong>Шаг 2 (Симплекс-шаг ${simplexSession.iteration + 1}):</strong> Введите индекс строки, столбца (с 0) и значение разрешающего элемента <code>a_{r,k}</code>.
        </p>
        ${field("Индекс строки (с 0)", "row", "")}
        ${field("Индекс столбца (с 0)", "column", "")}
        ${field("Разрешающий элемент", "pivot", "")}
        <button type="submit" class="primary-button">Выполнить шаг pivot</button>
      </form>
    `
      : session.simplexSetupConfirmed
        ? renderSimplexTableauHtml(session)
        : "";

  const step3Form = `
    ${
      session.productionPlan
        ? `<div class="subcard">
            <strong>Текущий план выпуска:</strong>
            кабель <b>c = ${fmt(session.productionPlan.cable)}</b>, детали <b>p = ${fmt(session.productionPlan.parts)}</b>.
          </div>`
        : ""
    }
    <form data-station-form="simplex-direct" class="station-form">
      <p class="form-instruction">
        <strong>Шаг 3 (Фиксация выпуска):</strong> Задайте объём производства кабеля <code>c</code> и деталей <code>p</code> на смену.
      </p>
      ${field("Кабель c", "cable", session.productionPlan ? String(session.productionPlan.cable) : "")}
      ${field("Детали p", "parts", session.productionPlan ? String(session.productionPlan.parts) : "")}
      <button type="submit" class="primary-button">Утвердить план выпуска</button>
    </form>
  `;

  const cableMax = getCableMaxLimit(state, cfg);
  return `
    <div class="station-workspace">
      ${renderResetToolbar()}
      ${renderWaveContextBox(session, "simplex")}
      ${renderDamagedRepairSubcard(session)}
      <div class="lesson-context">
        <strong>Задача 03 · Производственный цех · Энергия цеха e_w = ${fmtFloor(workshopEnergy, 3)}</strong>
        <p>Склад сырья: металл <b>M_t = ${fmt(state.metal, 1)}</b>, компоненты <b>K_t = ${fmt(state.components, 1)}</b>. Расход воды за смену: <code>${fmt(shiftEvent.waterDemand)}</code> (норма остатка <code>W_t ≥ 1,5</code>).</p>
        <p>Расход на 1 ед. кабеля <code>c</code> (ценность <code>${cfg.production.cableObjectiveWeight}</code>): станок <code>1</code> (лимит <code>${fmt(cableMax, 1)}</code>), энергия <code>1</code>, металл <code>2</code>, компоненты <code>1</code>.</p>
        <p>Расход на 1 ед. деталей <code>p</code> (ценность <code>${cfg.production.partsObjectiveWeight}</code>): энергия <code>1</code>, металл <code>1</code>, компоненты <code>2</code>.</p>
      </div>

      ${!session.simplexSetupConfirmed ? step1Form : pivotCard}

      ${step3Form}

      <div class="subcard">
        <strong>Итог по материалам (с учётом склада):</strong>
        Кабель: <b>${fmt(totalCable)}</b>, детали: <b>${fmt(totalParts)}</b>
        (ремонт Б1–Б2: <code>1,0 / 0,5</code>; инвертор: <code>0,5 / 0,5</code>; батарея: <code>0,5 / 0,7</code>).
      </div>

      ${renderNeutralStatusCard(fb)}

      <details class="theory-card">
        <summary>Теория: Симплекс-метод (Линейное программирование)</summary>
        <div class="theory-body">
          <p><strong>Постановка:</strong> максимизировать линейную функцию <code>Z = cᵀx</code> при ограничениях <code>Ax + s = b</code>, <code>x, s ≥ 0</code>.</p>
          <ol class="compact-list">
            <li>Входящая переменная (столбец <code>k</code>) выбирается по наиболее отрицательному коэффициенту в индексной строке <code>Z</code>.</li>
            <li>Выходящая строка <code>r</code> определяется по минимальному отношению <code>bᵢ / aᵢₖ</code> среди строк с <code>aᵢₖ &gt; 0</code>.</li>
            <li>Ведущая строка делится на <code>a_{r,k}</code>, затем столбец <code>k</code> зануляется в остальных строках до отсутствия отрицательных оценок в <code>Z</code>.</li>
          </ol>
        </div>
      </details>
    </div>
  `;
}

function renderDpSolvedHistoryTable(session: GameSession): string {
  const accepted = session.dpSession.history;
  if (accepted.length === 0) return "";

  return `
    <div class="subcard">
      <div class="subcard-head">
        <strong>Рассчитанные вами значения Беллмана V_t(S)</strong>
        <span>Шагов: ${accepted.length}</span>
      </div>
      <div class="table-scroll">
        <table class="simplex-table">
          <thead><tr><th>Смена</th><th>Ключ состояния S</th><th>V_t(S)</th><th>Выбранное действие</th></tr></thead>
          <tbody>
            ${accepted
              .map(
                (h) => `<tr>
                  <td>Смена ${h.stage + 1}</td>
                  <td><code>${safe(h.stateKey)}</code></td>
                  <td><strong>${h.submittedValue === null ? "−∞" : h.submittedValue}</strong></td>
                  <td>${h.submittedActionKey ? safe(recoveryShort[h.submittedActionKey] ?? h.submittedActionKey) : "Нет допустимого (−∞)"}</td>
                </tr>`,
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDpPanel(
  session: GameSession,
  fb: LearningFeedback,
  placedUpgrade: UpgradeId | null,
): string {
  const { dpSession, state } = session;
  const cfg = getSessionConfig(session);
  const availCable = state.cable + (session.productionPlan?.cable ?? 0);
  const availParts = state.parts + (session.productionPlan?.parts ?? 0);
  const endurance = cfg.endurance;
  const horizon = endurance ? ENDURANCE_FORECAST_LENGTH : cfg.totalShifts;
  const horizonEnd = endurance ? state.completedShifts + ENDURANCE_FORECAST_LENGTH : cfg.totalShifts;

  let body = "";
  if (!session.dpSetupConfirmed) {
    body = `
      <form data-station-form="dp-setup" class="station-form">
        <p class="form-instruction"><strong>Шаг 1 (Постановка ДП).</strong> Задайте горизонт и правило терминальной оценки <code>V_T(S)</code> после смены ${horizonEnd}.</p>
        <label class="input-field">
          <span>Горизонт планирования</span>
          <select name="horizonRule">
            <option value="">— Выберите —</option>
            <option value="${endurance ? "rolling" : "full-horizon"}">T = ${horizon} смены (обратная индукция)</option>
            <option value="one-shift">Только текущая смена (без учёта завтра)</option>
          </select>
        </label>
        <label class="input-field">
          <span>Терминальная оценка V_T(S)</span>
          <select name="terminalRule">
            <option value="">— Выберите —</option>
            ${endurance
              ? `<option value="survival-reserves">Комфорт и резервы жизнеспособного посёлка, иначе −∞</option>`
              : `<option value="win-2q">2·C_жиз при выполнении цели победы, иначе −∞</option>`}
            <option value="always-zero">Всегда 0</option>
          </select>
        </label>
        <button type="submit" class="primary-button">Подтвердить постановку Беллмана</button>
      </form>
    `;
  } else if (!dpSession.complete && dpSession.rows[dpSession.rowIndex]) {
    const row = dpSession.rows[dpSession.rowIndex]!;
    body = `
      ${renderDpSolvedHistoryTable(session)}
      <div class="subcard">
        <div class="subcard-head">
          <strong>Строка ${dpSession.rowIndex + 1} / ${dpSession.rows.length} (Смена ${row.stage + 1})</strong>
          <span>Состояние <code>${safe(row.stateKey)}</code></span>
        </div>
        <p class="muted-small">
          W = <b>${fmt(row.state.water)}</b> · F = <b>${fmt(row.state.fuel)}</b> · C = <b>${row.state.comfort}/5</b> ·
          Кабель = <b>${fmt(row.state.cable)}</b> · Детали = <b>${fmt(row.state.parts)}</b> ·
          Б1–Б2: <b>${row.state.assets.branchDamaged ? "обрыв" : "цела"} (${row.state.assets.switches.branch ? "ВКЛ" : "ВЫКЛ"})</b>
        </p>
        <div class="table-scroll">
          <table class="simplex-table">
            <thead>
              <tr>
                <th>Действие a</th>
                <th>Награда r</th>
                <th>Ключ след. состояния S'</th>
                <th>Параметры S'</th>
              </tr>
            </thead>
            <tbody>
              ${row.candidates
                .map(
                  (c) => `<tr>
                    <th>${safe(recoveryShort[c.actionKey] ?? c.actionKey)}</th>
                    <td>${c.reward}</td>
                    <td><code>${safe(c.nextStateKey)}</code></td>
                    <td>W:${fmt(c.nextState.water)} · F:${fmt(c.nextState.fuel)} · C:${c.nextState.comfort} · Б1–Б2:${c.nextState.assets.branchDamaged ? "обрыв" : "цела"}(${c.nextState.assets.switches.branch ? "ВКЛ" : "ВЫКЛ"})</td>
                  </tr>`,
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
      <form data-station-form="dp-row" class="station-form">
        <p class="form-instruction">
          <strong>Шаг 2 (Обратная индукция):</strong> Вычислите <code>V_t(S) = max [r + V_{t+1}(S')]</code>. Для пустых/отрицательных исходов используйте пустое поле или <code>-inf</code>.
        </p>
        ${field("Значение V_t(S)", "value", "")}
        <label class="input-field">
          <span>Оптимальное действие</span>
          <select name="action">
            <option value="__choose__">— Выберите действие —</option>
            ${row.candidateActionKeys.map((k) => `<option value="${k}">${safe(recoveryShort[k] ?? k)}</option>`).join("")}
            <option value="">Нет допустимого (все ветки дают −∞)</option>
          </select>
        </label>
        <div class="preview-actions">
          <button type="submit" class="primary-button">Записать строку Беллмана</button>
          <button type="button" class="secondary-button" data-game-action="skip-dp">Перейти к выбору проекта</button>
        </div>
      </form>
    `;
  } else {
    body = `
      ${renderDpSolvedHistoryTable(session)}
      <div class="subcard">
        <div class="subcard-head">
          <strong>Выбор проекта развития</strong>
          <span>На складе: ${fmt(availCable)} каб. / ${fmt(availParts)} дет.</span>
        </div>
        <div class="choice-cards">
          ${([...cfg.availableUpgrades, null] as readonly (UpgradeId | null)[])
            .map((act) => {
              const key = act ?? "wait";
              const def = act ? cfg.upgrades[act] : null;
              const selected = session.dpChoiceConfirmed && session.recoveryAction === act;
              const costText = def ? `${def.cableCost} каб., ${def.partsCost} дет.` : "без затрат";
              const statusNote = def ? `r = +${def.reward} · ${def.description}` : "резерв материалов";

              return `<button type="button" class="choice-card${selected ? " is-selected" : ""}" data-select-recovery="${key}">
                <strong>${recoveryShort[key] ?? key}</strong>
                <small>Затраты: ${costText}</small>
                <small>${safe(statusNote)}</small>
              </button>`;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  const selectedUpgrade = session.dpChoiceConfirmed ? session.recoveryAction : null;
  const isPlacedOnMap = selectedUpgrade !== null && placedUpgrade === selectedUpgrade;
  const forecast = endurance
    ? cfg.events.map((ev, offset) => offset === 0
      ? ev : getShiftEvent(ev.shiftNumber - 1, getEnduranceShiftConfig(endurance.seed, ev.shiftNumber - 1)))
    : cfg.events.slice(state.completedShifts);
  const forecastText = forecast
    .map((ev) => {
      const delivery = endurance && ev.shiftNumber > state.completedShifts + 1 && getEnduranceDelivery(ev.shiftNumber);
      return `Смена ${ev.shiftNumber}: ☀ ${fmt(ev.solarBase, 1)} / 💧 −${fmt(ev.waterDemand, 1)}${delivery ? ` / поставка F +${fmt(delivery.fuel)}, М +${delivery.metal}, К +${delivery.components}` : ""}`;
    })
    .join(" · ");

  return `
    <div class="station-workspace">
      ${renderResetToolbar()}
      ${renderWaveContextBox(session, "dp")}
      ${renderDamagedRepairSubcard(session)}
      <div class="lesson-context">
        <strong>Задача 04 · Штаб развития и прогноз погоды (T = ${horizon})</strong>
        <p><b>${forecastText || "Финиш"}</b></p>
        ${endurance
          ? `<p>Оценка на конце прогноза <code>V_T = 2·C_жиз + min(W, 3) + min(F, 1,5) + B</code>. Если посёлок погибает, <code>V_T = −∞</code>.</p>`
          : `<p>К финишу миссии подключите Б1–Б2 и удержите воду <code>W ≥ 1,5</code> и комфорт <code>C_жиз ≥ 3</code>.</p>`}
        <p>Доступно: <b>Ремонт Б1–Б2</b> (1,0 / 0,5), <b>Инвертор</b> (0,5 / 0,5, +0,5☀), <b>Батарея</b> (0,5 / 0,7, +1,0 емк.)${cfg.availableUpgrades.includes("greenhouse") ? `, <b>Теплица</b> (0,6 / 0,5, +0,6 цех, +0,35💧)` : ""}${cfg.availableUpgrades.includes("purifier") ? `, <b>Водоочиститель</b> (0,5 / 0,8, +0,45💧, КПД насоса +0,25)` : ""}.</p>
      </div>

      ${body}

      ${
        selectedUpgrade !== null
          ? `<div class="subcard placement-callout">
              <div class="subcard-head">
                <strong>Строительная площадка 2D-карты</strong>
                <span>${isPlacedOnMap ? "✓ Площадка отмечена на карте" : "Необязательно: разместить на карте"}</span>
              </div>
              <div class="preview-actions">
                <button type="button" class="secondary-button" data-start-placement="${selectedUpgrade}">
                  ${isPlacedOnMap ? "📍 Посмотреть площадку" : "📍 Разместить на площадке 2D-карты"}
                </button>
              </div>
            </div>`
          : ""
      }

      ${renderNeutralStatusCard(fb)}

      <details class="theory-card">
        <summary>Теория: Динамическое программирование (уравнение Беллмана)</summary>
        <div class="theory-body">
          <p><strong>Уравнение Беллмана (обратная индукция):</strong></p>
          <p class="formula-line">V_t(S) = max_{a ∈ U(S)} [ r(S, a) + V_{t+1}(T(S, a)) ]</p>
          <ol class="compact-list">
            <li>Расчёт идёт с конца горизонта: сначала вычисляются значения для Смены 2 через <code>V_T(S')</code>, затем для Смены 1 с опорой на <code>V_1(S')</code>.</li>
            <li>Терминальная оценка <code>V_T(S)</code> равна <code>2·C_жиз</code> при выполнении условий победы (Б1–Б2 без обрыва и с включённым рубильником, <code>W ≥ 1,5</code>, <code>C_жиз ≥ 3</code>), иначе <code>−∞</code>.</li>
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
  stationFeedbacks: Partial<Record<StationId, LearningFeedback>> = {},
  placedUpgrade: UpgradeId | null = null,
): string {
  if (!modal) return "";

  const meta = stationMeta[modal];
  const fb: LearningFeedback = stationFeedbacks[modal] ?? {
    kind: "accepted",
    title: meta.title,
    message: "Настройте параметры станции и при необходимости переходите к следующим шагам.",
    revealsAnswer: false,
  };
  const body =
    modal === "diesel"
      ? renderDieselPanel(session, fb)
      : modal === "lagrange"
        ? renderLagrangePanel(session, fb)
        : modal === "simplex"
          ? renderSimplexPanel(session, fb)
          : renderDpPanel(session, fb, placedUpgrade);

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
