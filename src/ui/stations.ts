import {
  dieselCost,
  getLowerEnvelopeAt,
  getSimplexSolution,
  solveSimplexToEnd,
  createProductionSimplexProblem,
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
import type { LineSwitchId } from "../domain/types.ts";
import type { LearningFeedback } from "../learning/index.ts";

function safe(value: string): string {
  return value.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

function fmt(value: number, digits = 2): string {
  return value.toFixed(digits).replace(".", ",");
}

const recoveryShort: Record<string, string> = {
  repair: "Починить линию Б1–Б2",
  inverter: "Усилить инвертор солнца",
  battery: "Расширить аккумулятор",
  wait: "Дежурство без трат",
};

function field(label: string, name: string, value = "", placeholder = ""): string {
  return `<label class="input-field">
    <span>${label}</span>
    <input name="${name}" type="text" value="${safe(value)}" placeholder="${safe(placeholder)}" autocomplete="off" />
  </label>`;
}

function renderFeedbackCard(fb: LearningFeedback): string {
  const tone =
    fb.kind === "incorrect-step" || fb.kind === "empty-input" || fb.kind === "invalid-input"
      ? "fb-error"
      : fb.kind === "feasible-suboptimal" || fb.kind === "extra-parameter"
        ? "fb-warn"
        : "fb-ok";

  return `
    <div class="feedback-box ${tone}" role="status" aria-live="polite">
      <div class="feedback-head"><strong>${safe(fb.title)}</strong></div>
      <p>${safe(fb.message)}</p>
    </div>`;
}

function renderBatteryControls(session: GameSession): string {
  const bounds = getBatteryDeltaBounds(session.state);
  const limit = getBatteryRateLimit(session.state);
  const charge = session.state.batteryCharge;
  const cap = session.state.batteryCapacity;
  const options: Array<{ label: string; delta: number; disabled: boolean }> = [
    { label: `Подпитать сеть (${bounds.minDelta.toFixed(2)})`, delta: bounds.minDelta, disabled: bounds.minDelta >= -0.01 },
    { label: "В резерве (0)", delta: 0, disabled: false },
    { label: `Копить на завтра (+${bounds.maxDelta.toFixed(2)})`, delta: bounds.maxDelta, disabled: bounds.maxDelta <= 0.01 },
  ];
  return `
    <div class="subcard">
      <div class="subcard-head">
        <strong>Аккумуляторный банк</strong>
        <span>Заряд ${fmt(charge)} / ${fmt(cap)} (за смену ±${fmt(limit)})</span>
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

function renderDieselPanel(session: GameSession): string {
  const { state, dieselSession } = session;
  const interval = getDieselInterval(state);
  const solar = getSolarEnergy(state);
  const activeLoad = getActiveDieselLoad(session);
  const budget = getEffectiveEnergyBudget(session);

  const lo = dieselSession.interval.lower;
  const hi = Math.max(lo + 0.01, interval.maximum);
  const draftX = Math.max(lo, Math.min(hi, Number(session.draftDieselX) || (hi * 0.55)));

  const plotPoints = Array.from({ length: 61 }, (_, idx) => {
    const x = lo + ((hi - lo) * idx) / 60;
    const c = dieselCost(x);
    const l = dieselSession.samples.length > 0 ? getLowerEnvelopeAt(dieselSession.samples, dieselSession.lipschitzBound, x) : c;
    return { x, c, l };
  });
  const yVals = plotPoints.flatMap((pt) => [pt.c, pt.l]);
  const minY = Math.min(...yVals);
  const maxY = Math.max(...yVals);
  const spanY = Math.max(0.05, maxY - minY);
  const px = (x: number) => 36 + ((x - lo) / (hi - lo)) * 568;
  const py = (y: number) => 148 - ((y - minY) / spanY) * 112;

  const lowerPath = plotPoints.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)},${py(p.l).toFixed(1)}`).join(" ");
  // Reveal actual vibration curve only near probed samples (fog of resonance!) or when converged
  const revealedCurve = dieselSession.status === "converged"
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
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>Дизель-генератор · Обороты и резонанс</strong>
        <p>Топлива в бочках: <b>${fmt(state.fuel)}</b> (хватает до <code>x = ${hi.toFixed(2)}</code>). На разных оборотах турбина гудит по-разному — прослушай пару точек рычагом, чтобы найти самую тихую и экономичную зону (огибающая ломаной подскажет провал износа).</p>
      </div>

      <div class="subcard pressure-console">
        <div class="subcard-head">
          <strong>Рычаг оборотов: <span data-rpm-val>${draftX.toFixed(2)}</span></strong>
          <span>Мощность: <b data-rpm-pwr>+${(2 + 8 * draftX).toFixed(2)}</b> · Расход: <b data-rpm-fuel>${(0.2 + 0.8 * draftX).toFixed(2)}</b></span>
        </div>
        <div class="wheel-row">
          <input type="range" min="${lo.toFixed(2)}" max="${hi.toFixed(2)}" step="0.01" value="${draftX.toFixed(2)}" data-rpm-slider />
          <button type="button" class="primary-button" data-tune-rpm>Проверить и применить</button>
        </div>
        <div class="pill-row">
          ${dieselSession.nextPoint !== null && dieselSession.status !== "converged" ? `<button type="button" class="chip-button is-recommended" data-probe-x="${dieselSession.nextPoint.toFixed(4)}">★ Прослушать провал (${dieselSession.nextPoint.toFixed(2)})</button>` : ""}
          <button type="button" class="chip-button chip-extra" data-extra-param="diesel:вода:${fmt(state.water)}">+ Подать воду в охлаждение (тест защиты)</button>
        </div>
      </div>

      <svg class="lesson-plot" data-diesel-plot data-lo="${lo}" data-hi="${hi}" viewBox="0 0 640 180" role="img" aria-label="Акустика износа турбины">
        ${gridLines}
        <path d="M36 148H604M36 24V148" stroke="#5b5344" fill="none" />
        ${revealedCurve}
        <path d="${lowerPath}" fill="none" stroke="#e2a743" stroke-width="1.8" stroke-dasharray="5 4" />
        ${dieselSession.nextPoint !== null ? `<line x1="${px(dieselSession.nextPoint).toFixed(1)}" y1="24" x2="${px(dieselSession.nextPoint).toFixed(1)}" y2="148" stroke="#e2a743" stroke-dasharray="2 3" opacity="0.7" />` : ""}
        ${dieselSession.samples
          .map(
            (s) =>
              `<circle cx="${px(s.x).toFixed(1)}" cy="${py(s.value).toFixed(1)}" r="4.5" fill="#e2a743" stroke="#141310" stroke-width="1.3" />`,
          )
          .join("")}
        <text x="42" y="16" fill="#9bc284" font-size="10">Клик по графику = быстрый замер оборотов</text>
        <text x="435" y="16" fill="#e2a743" font-size="10">Граница износа (ломаная)</text>
      </svg>

      ${
        activeLoad !== null
          ? `<div class="success-note">Дизель настроен на <strong>x = ${activeLoad.toFixed(3)}</strong>. Вместе с солнцем (${fmt(solar)}) и батареей сеть получает <strong>${fmt(budget)}</strong>.</div>`
          : ""
      }

      ${renderBatteryControls(session)}
      ${renderFeedbackCard(session.lastFeedback)}
    </div>
  `;
}

function renderLagrangePanel(session: GameSession): string {
  const { switches, state } = session;
  const caps = getEnergyCaps(switches);
  const budget = getEffectiveEnergyBudget(session);

  const switchItems: Array<{ id: LineSwitchId; label: string; capText: string; locked?: boolean }> = [
    { id: "residential", label: "Жилой квартал", capText: "до 5" },
    { id: "branch", label: "Блоки Б1–Б2", capText: state.assets.branchDamaged ? "обрыв" : "свет блокам", locked: state.assets.branchDamaged },
    { id: "pump", label: "Водонасосная", capText: "до 4" },
    { id: "workshop", label: "Мастерская", capText: "до 3" },
  ];

  const lam = session.draftLambda;
  const wRes = caps.residential > 0 ? Math.min(caps.residential, Math.max(0, 5 / lam - 1)) : 0;
  const wPump = caps.pump > 0 ? Math.min(caps.pump, Math.max(0, 4 / lam - 1)) : 0;
  const wWork = caps.workshop > 0 ? Math.min(caps.workshop, Math.max(0, 3 / lam - 1)) : 0;
  const wSum = wRes + wPump + wWork;
  const capSum = caps.residential + caps.pump + caps.workshop;
  const targetE = Math.min(budget, capSum);
  const diff = wSum - targetE;
  const balanced = Math.abs(diff) <= 0.15 && wSum <= budget + 0.005;

  return `
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>Щиток подстанции · Доступно ${fmt(budget, 2)} мощности</strong>
        <p>Включай рубильники и крути клапан давления сети <code>λ</code>: подстанция сама делит ток по важности объектов (дома ×5, насос ×4, цех ×3) так, чтобы каждый дополнительный киловатт приносил равную пользу.</p>
      </div>

      <div class="subcard">
        <div class="subcard-head"><strong>Рубильники линий</strong><span>Клик включает или отключает ветку</span></div>
        <div class="switch-grid">
          ${switchItems
            .map((item) => {
              const on = !item.locked && switches[item.id];
              return `<button type="button" class="switch-tile ${item.locked ? "is-locked" : on ? "is-on" : "is-off"}" data-toggle-switch="${item.id}" ${item.locked ? "aria-disabled=\"true\"" : ""}>
                <strong>${item.label}</strong>
                <small>${item.capText} · ${item.locked ? "ОБРЫВ" : on ? "ВКЛ" : "ВЫКЛ"}</small>
              </button>`;
            })
            .join("")}
        </div>
      </div>

      <div class="subcard pressure-console">
        <div class="subcard-head">
          <strong>Клапан давления сети (λ = <span data-lam-val>${lam.toFixed(2)}</span>)</strong>
          <span class="${wSum > budget + 0.005 ? "text-danger" : balanced ? "text-ok" : "text-warn"}" data-lam-balance>
            Нагрузка: ${wSum.toFixed(2)} / ${targetE.toFixed(2)} (${diff > 0 ? "+" : ""}${diff.toFixed(2)})
          </span>
        </div>
        <div class="wheel-row">
          <button type="button" class="chip-button" data-lambda-step="-0.05">−0,05</button>
          <button type="button" class="chip-button" data-lambda-step="-0.01">−0,01</button>
          <input type="range" min="0.40" max="3.00" step="0.01" value="${lam.toFixed(2)}" data-lambda-slider />
          <button type="button" class="chip-button" data-lambda-step="0.01">+0,01</button>
          <button type="button" class="chip-button" data-lambda-step="0.05">+0,05</button>
        </div>

        <div class="meter-grid">
          <div class="meter-row">
            <span>Дома (важность 5 · нужно ≥3)</span>
            <div class="meter-bar"><div class="meter-fill${wRes < 3 && caps.residential > 0 ? " is-low" : ""}" style="width:${(wRes / 5) * 100}%"></div></div>
            <strong data-lam-res>${wRes.toFixed(2)} / ${caps.residential}</strong>
          </div>
          <div class="meter-row">
            <span>Насос (важность 4 · +0,6 воды/ед.)</span>
            <div class="meter-bar"><div class="meter-fill" style="width:${(wPump / 4) * 100}%"></div></div>
            <strong data-lam-pump>${wPump.toFixed(2)} / ${caps.pump}</strong>
          </div>
          <div class="meter-row">
            <span>Цех (важность 3 · станки)</span>
            <div class="meter-bar"><div class="meter-fill" style="width:${(wWork / 3) * 100}%"></div></div>
            <strong data-lam-work>${wWork.toFixed(2)} / ${caps.workshop}</strong>
          </div>
        </div>

        <div class="preview-actions">
          <button type="button" class="primary-button" data-apply-wheel-direct>Подать ток в сеть</button>
        </div>
      </div>

      <details class="subcard">
        <summary>Ручной байпас (перекинуть ток вручную с перекосом)</summary>
        <form data-station-form="lagrange-direct" class="station-form">
          ${field("Дома h", "residential", wRes.toFixed(2))}
          ${field("Насос w", "pump", wPump.toFixed(2))}
          ${field("Цех m", "workshop", wWork.toFixed(2))}
          <button class="secondary-button" type="submit">Подать вручную</button>
        </form>
      </details>

      ${renderFeedbackCard(session.lastFeedback)}
    </div>
  `;
}

function renderSimplexPanel(session: GameSession): string {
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

  return `
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>Станки мастерской · Энергия цеха ${fmt(workshopEnergy)}</strong>
        <p>Цех выпускает <b>кабель</b> (важнее, ценность 5) и <b>запчасти</b> (ценность 4). Сырья на складе: металл <b>${fmt(state.metal, 1)}</b>, чипы <b>${fmt(state.components, 1)}</b>. Для починки линии Б1–Б2 нужен <b>1 кабель и 0,5 запчасти</b>.</p>
      </div>

      <div class="subcard pressure-console">
        <div class="subcard-head">
          <strong>Узкие места цеха (раскрой по симплексу)</strong>
          <span>Ценность партии: <b>${(5 * curC + 4 * curP).toFixed(2)}</b></span>
        </div>
        <div class="meter-grid">
          <div class="meter-row">
            <span>Станок намотки кабеля (c ≤ 1)</span>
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

        <div class="preview-actions">
          ${
            simplexSession.status !== "optimal"
              ? `<button type="button" class="secondary-button" data-step-bottleneck>Переключить станок на следующий упор (${simplexSession.iteration} шаг)</button>`
              : ""
          }
          <button type="button" class="primary-button" data-craft-batch="${optC.toFixed(4)}:${optP.toFixed(4)}">
            Запустить лучший выпуск (каб. ${optC.toFixed(2)}, запч. ${optP.toFixed(2)})
          </button>
        </div>
      </div>

      <details class="subcard">
        <summary>Ручная партия или матрица симплекс-шагов</summary>
        <form data-station-form="simplex-direct" class="station-form">
          ${field("Кабель c", "cable", curC.toFixed(2))}
          ${field("Запчасти p", "parts", curP.toFixed(2))}
          <button class="secondary-button" type="submit">Выпустить свою партию</button>
        </form>
      </details>

      ${renderFeedbackCard(session.lastFeedback)}
    </div>
  `;
}

function renderDpPanel(session: GameSession): string {
  const { dpResult } = session;
  const candidates = dpResult.initialNode.candidates;
  const optimalKey = dpResult.policy[0]?.action ?? null;

  return `
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>Штаб и Склад · Ночной наряд на ремонт</strong>
        <p>Прогноз на смену 2: солнце упадёт до <b>0,5</b>. Выбери, на что потратить выпущенные кабель и запчасти после этой смены (оценка горизонта 2 смены подсказывает, выдержит ли посёлок завтра).</p>
      </div>

      <div class="choice-cards">
        ${candidates
          .map((cand) => {
            const act = cand.action;
            const key = cand.actionKey;
            const selected = session.dpSession.complete && session.recoveryAction === act;
            const ns = cand.nextState;
            const isFail = cand.value === null;
            const isBest = act === optimalKey && !isFail;
            const costText = act
              ? `${MISSION_CONFIG.upgrades[act].cableCost} каб., ${MISSION_CONFIG.upgrades[act].partsCost} запч.`
              : "без затрат";

            return `<button type="button" class="choice-card${selected ? " is-selected" : ""}" data-night-order="${key}">
              <strong>${recoveryShort[key] ?? key}${isBest ? " ★" : ""}</strong>
              <small>Цена: ${costText}</small>
              <small>После смены: вода ${fmt(ns.water)}, комфорт ${ns.comfort}/5, ${ns.assets.branchDamaged ? "линия оборвана" : "линия цела"}</small>
              <small style="color:${isFail ? "#e87863" : "#e2a743"};font-weight:700;">
                ${isFail ? "⚠️ Завтра провал миссии" : `Прогноз надёжности: ${cand.value}`}
              </small>
            </button>`;
          })
          .join("")}
      </div>

      ${renderFeedbackCard(session.lastFeedback)}
    </div>
  `;
}

export type ModalMode = StationId | "preview" | null;

const stationMeta: Record<StationId, { title: string; subtitle: string }> = {
  diesel: { title: "Дизельная и аккумулятор", subtitle: "Резонанс турбины · тень метода ломаных" },
  lagrange: { title: "Щиток подстанции", subtitle: "Давление сети · тень множителей Лагранжа" },
  simplex: { title: "Мастерская", subtitle: "Раскрой по узким местам · тень симплекс-метода" },
  dp: { title: "Склад и штаб", subtitle: "Ночной наряд · тень прогноза Беллмана" },
};

export function renderStationModal(session: GameSession, modal: ModalMode): string {
  if (!modal) return "";

  if (modal === "preview") {
    return `
      <div class="modal-backdrop" data-close-modal>
        <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="Завершение смены">
          <header class="modal-header">
            <div>
              <p class="eyebrow">ИТОГИ ПОДГОТОВКИ</p>
              <h2>Запуск смены ${session.state.completedShifts + 1}</h2>
            </div>
            <button type="button" class="icon-close" data-close-modal aria-label="Закрыть окно">✕</button>
          </header>
          <div class="modal-body">
            ${renderPreviewPanel(session)}
          </div>
        </section>
      </div>
    `;
  }

  const meta = stationMeta[modal];
  const body =
    modal === "diesel"
      ? renderDieselPanel(session)
      : modal === "lagrange"
        ? renderLagrangePanel(session)
        : modal === "simplex"
          ? renderSimplexPanel(session)
          : renderDpPanel(session);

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

function renderPreviewPanel(session: GameSession): string {
  const preview = session.shiftPreview;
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
    return `
      <section class="panel preview-panel">
        <div class="section-heading">
          <div>
            <p class="eyebrow">СВОДКА СМЕНЫ ${preview.shiftNumber}</p>
            <h2>${preview.canApply ? "Посёлок готов к пуску" : "В сети обнаружена авария"}</h2>
          </div>
          <span class="status-pill">${preview.status.kind === "won" ? "ПОБЕДА" : preview.status.kind === "lost" ? "УГРОЗА КРАХА" : "ДОПУСТИМО"}</span>
        </div>
        ${preview.errors.length ? `<ul class="feedback-box fb-error">${preview.errors.map((e) => `<li>${safe(e)}</li>`).join("")}</ul>` : ""}
        ${preview.warnings.length ? `<ul class="feedback-box fb-warn">${preview.warnings.map((w) => `<li>${safe(w)}</li>`).join("")}</ul>` : ""}
        <div class="causal-grid">
          ${preview.causalNotes.map((n) => `<div>${safe(n)}</div>`).join("")}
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
          ${preview.canApply ? `<button type="button" class="primary-button" data-game-action="commit-shift">Запустить смену ${preview.shiftNumber}</button>` : ""}
          <button type="button" class="secondary-button" data-game-action="edit-shift">Вернуться в посёлок</button>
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
          <h2>${ready ? "Все 4 объекта настроены" : `Настроено объектов: ${doneCount} / 4`}</h2>
        </div>
        <button type="button" class="primary-button" data-game-action="preview-shift" ${ready ? "" : "disabled"}>
          Проверить итог смены
        </button>
      </div>
      <p class="muted-small">Пока смена не запущена, можно гулять по посёлку и менять любые настройки.</p>
    </section>
  `;
}
