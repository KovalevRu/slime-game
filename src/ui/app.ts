import { getSessionConfig, type GameSession, type StationId } from "../app/session.ts";
import { ENDURANCE_MILESTONE, getEnduranceStage } from "../domain/mission.ts";
import { getMissionStatus } from "../domain/model.ts";
import type { AlgorithmStepAudit, ShiftEfficiencyEvaluation } from "../domain/types.ts";
import { getAverageVillageHappiness } from "../world/simulation.ts";
import type { WorldState } from "../world/types.ts";

function fmt(v: number, digits = 2): string {
  return v.toFixed(digits).replace(".", ",");
}

function safe(v: string): string {
  return v.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

const stationTitles: Record<StationId, string> = {
  diesel: "01 · Ломаные (Дизель и ΔB)",
  lagrange: "02 · Лагранж / ККТ (Сеть)",
  simplex: "03 · Симплекс-метод (Цех)",
  dp: "04 · Беллман (Штаб развития)",
};

function renderStationAuditSection(
  audits: AlgorithmStepAudit[],
  evaluation?: ShiftEfficiencyEvaluation,
): string {
  const stations: StationId[] = ["diesel", "lagrange", "simplex", "dp"];
  return stations
    .map((st) => {
      const items = audits.filter((a) => a.station === st);
      const score = evaluation?.stations.find((s) => s.station === st);
      const effPct = score ? Math.round(score.efficiency * 100) : null;
      const thrPct = score ? Math.round(score.threshold * 100) : null;

      const errCount = items.filter((a) => a.severity === "error").length;
      const subCount = items.filter((a) => a.severity === "suboptimal").length;
      const badge = score
        ? `<span class="${score.passed ? "text-ok" : "text-danger"}">Эффективность: ${effPct}% (порог ${thrPct}%)</span>`
        : items.length === 0
          ? `<span class="text-warn">Не настраивалось</span>`
          : errCount > 0
            ? `<span class="text-danger">Ошибок: ${errCount}${subCount > 0 ? `, откл.: ${subCount}` : ""}</span>`
            : subCount > 0
              ? `<span class="text-warn">Отклонения (${subCount})</span>`
              : `<span class="text-ok">Совпадает с алгоритмом</span>`;

      const comparisonHtml = score
        ? `<div class="audit-item ${score.passed ? "is-ok" : "is-error"}">
            <div class="audit-head">
              <strong>Сравнение итога с эталонным алгоритмом</strong>
              <span>${score.passed ? "✓ Выше порога" : "✕ Ниже порога"}</span>
            </div>
            <div class="audit-row"><b>Ваш итог:</b> ${safe(score.playerMetric)}</div>
            <div class="audit-row"><b>Эталон алгоритма:</b> ${safe(score.optimalMetric)}</div>
            <div class="audit-row"><b>Отклонение / дефицит:</b> ${safe(score.deficitSummary)}</div>
          </div>`
        : "";

      return `
        <div class="subcard postmortem-station">
          <div class="subcard-head">
            <strong>${stationTitles[st]}</strong>
            ${badge}
          </div>
          ${comparisonHtml}
          ${
            items.length === 0
              ? `<p class="muted-small">Игрок не задал параметры на этой станции — применены нулевые значения по умолчанию.</p>`
              : `<div class="audit-list">
                  ${items
                    .map(
                      (item) => `<div class="audit-item is-${item.severity}">
                        <div class="audit-head">
                          <strong>${safe(item.stepLabel)}</strong>
                          <span>${item.severity === "ok" ? "✓ В норме" : item.severity === "suboptimal" ? "⚠ Отклонение" : "✕ Ошибка"}</span>
                        </div>
                        <div class="audit-row"><b>Ваш ввод:</b> ${safe(item.playerInput)}</div>
                        <div class="audit-row"><b>Алгоритм:</b> ${safe(item.expectedLogic)}</div>
                        <div class="audit-row"><b>Эффект в мире:</b> ${safe(item.impactSummary)}</div>
                      </div>`,
                    )
                    .join("")}
                </div>`
          }
        </div>
      `;
    })
    .join("");
}

export function renderResultOverlay(session: GameSession, world: WorldState): string {
  const { state, history } = session;
  const cfg = getSessionConfig(session);
  const status = getMissionStatus(state, cfg);
  const latest = history[history.length - 1];

  const reasonLabels: Record<string, string> = {
    "water-depleted": "Запас воды полностью исчерпан — посёлок остался без водоснабжения.",
    "water-below-target": "К финишу смены запас воды оказался ниже целевого порога 1,5.",
    "comfort-too-low": "Комфорт в жилых домах рухнул ниже критического уровня.",
    "comfort-below-target": "Комфорт жителей на финише оказался ниже целевого порога 3/5.",
    "fuel-depleted": "Топливо дизель-генератора выгорело полностью.",
    "diesel-infeasible": "Остатка топлива не хватает на минимальный пуск дизеля в следующей смене.",
    "branch-still-damaged": "Ответвление к жилым блокам Б1–Б2 осталось оборванным.",
    "branch-disconnected": `Ответвление Б1–Б2 не было подключено рубильником к концу Смены ${cfg.totalShifts}.`,
    "resident-fatalities": "Во время аварии в энергосети или дефицита жизнеобеспечения погибли жители посёлка.",
    "diesel-destroyed": "Дизель-генератор разрушен — автономное энергоснабжение посёлка невозможно.",
    "grid-catastrophe": "Каскадная авария вывела энергосеть из строя.",
    "mission-succeeded": "Ответвление восстановлено и запитано, вода, тепло и жители спасены!",
  };

  const avgHappiness = getAverageVillageHappiness(world);
  const aliveCount = world.npcs.filter((n) => n.alive).length;
  const brokenList: string[] = [];
  if (state.assets.dieselDamaged) brokenList.push("Дизель-генератор");
  if (state.assets.substationDamaged) brokenList.push("Подстанция (силовая шина)");
  if (state.assets.residentialDamaged) brokenList.push("Трансформатор жилого сектора");
  if (state.assets.batteryDamaged) brokenList.push("Аккумуляторная батарея");
  if (state.assets.pumpDamaged) brokenList.push("Насосная станция");
  if (state.assets.workshopDamaged) brokenList.push("Производственный цех");
  if (state.assets.branchDamaged) brokenList.push("Линия Б1–Б2");

  const latestAccidents = latest?.result.accidents ?? [];
  const latestTimeline = latest?.result.timeline ?? [];
  const latestEval = latest?.result.evaluation;
  const effPct = latestEval ? Math.round(latestEval.overallEfficiency * 100) : null;
  const thrPct = latestEval ? Math.round(latestEval.survivalThreshold * 100) : null;

  const { evaluatedShifts, efficiencySum, stationSums } = session.reportTotals;
  const avgMissionPct = evaluatedShifts ? Math.round(100 * efficiencySum / evaluatedShifts) : null;
  const survived = Math.max(0, state.completedShifts - Number(status.kind === "lost" && status.reason !== "diesel-infeasible"));
  const stage = getEnduranceStage(Math.max(0, state.completedShifts - 1));
  const missionGrade =
    status.kind === "lost"
      ? "F (Авария)"
      : avgMissionPct === null
        ? "—"
        : avgMissionPct >= 95
          ? "S (Эталон)"
          : avgMissionPct >= 88
            ? "A (Отлично)"
            : avgMissionPct >= 78
              ? "B (Устойчиво)"
              : "C (На грани)";

  return `
    <div class="modal-backdrop">
      <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="Post-mortem разбор смены">
        <header class="modal-header">
          <div>
            <p class="eyebrow">СМЕНА ${state.completedShifts} · ${cfg.endurance ? stage : cfg.name}</p>
            <h2>${
              status.kind === "won"
                ? "Победа: свет вернулся во все дома!"
                : status.kind === "lost"
                  ? `Прохождение завершено · пережито смен: ${survived}`
                  : cfg.endurance && state.completedShifts === ENDURANCE_MILESTONE
                    ? "10 смен пережито. Посёлок продолжает работу"
                    : "Итоги смены"
            }</h2>
          </div>
          ${status.kind === "ongoing" ? `<button type="button" class="icon-close" data-screen="shift" aria-label="Продолжить">✕</button>` : ""}
        </header>
        <div class="modal-body report-panel">
          <p class="intro-copy">${safe(status.reason ? reasonLabels[status.reason] ?? "" : "Симуляция цикла завершена. Ниже показана реальная цепочка событий и расхождения с алгоритмами.")}</p>

          <div class="report-summary">
            <div><span>Жители</span><strong class="${aliveCount < world.npcs.length ? "text-danger" : "text-ok"}">${aliveCount} / ${world.npcs.length} живы (${avgHappiness}%)</strong></div>
            <div><span>Эффективность цикла</span><strong class="${latestEval ? (latestEval.survivedThreshold ? "text-ok" : "text-danger") : ""}">${latestEval ? `${effPct}% (порог ≥ ${thrPct}%)` : "—"}</strong></div>
            <div><span>Ответвление Б1–Б2</span><strong>${state.assets.branchDamaged ? "Обрыв" : state.assets.switches.branch ? "Запитано" : "Выкл"}</strong></div>
            <div><span>Вода / Комфорт</span><strong class="${state.water < 1.5 || state.comfort < 3 ? "text-danger" : ""}">${fmt(state.water)} / ${state.comfort} из 5</strong></div>
          </div>

          ${
            status.kind !== "ongoing" && avgMissionPct !== null
              ? `<div class="rating-banner ${status.kind === "won" ? "is-won" : "is-lost"}">
                  <div>
                    <strong>${cfg.endurance ? `Средняя эффективность за прохождение · ${avgMissionPct}%` : `Рейтинг миссии · ${safe(missionGrade)}`}</strong>
                    <span>${(Object.keys(stationTitles) as StationId[]).map((id) => `${stationTitles[id]} ${Math.round(100 * stationSums[id] / evaluatedShifts)}%`).join(" · ")}</span>
                  </div>
                </div>`
              : ""
          }

          ${latest?.diffs.length ? `<ul class="feedback-details">${latest.diffs.filter((diff) => !diff.startsWith("АВАРИЯ:") && !diff.startsWith("ПОТЕРЯ:")).map((diff) => `<li>${safe(diff)}</li>`).join("")}</ul>` : ""}

          ${
            state.casualties.length > 0
              ? `<div class="feedback-box fb-error">
                  <div class="feedback-head"><strong>Потери среди жителей (${state.casualties.length})</strong></div>
                  <ul class="feedback-details">
                    ${state.casualties.map((c) => `<li><b>${safe(c.name)}</b> (Смена ${c.shiftNumber}): ${safe(c.cause)}</li>`).join("")}
                  </ul>
                </div>`
              : ""
          }

          ${
            latestAccidents.length > 0 || brokenList.length > 0
              ? `<div class="feedback-box fb-warn">
                  <div class="feedback-head"><strong>Аварии и повреждённые узлы (${brokenList.length > 0 ? safe(brokenList.join(", ")) : "сбои сети"})</strong></div>
                  ${
                    latestAccidents.length > 0
                      ? `<ul class="feedback-details">${latestAccidents.map((a) => `<li>${safe(a)}</li>`).join("")}</ul>`
                      : ""
                  }
                </div>`
              : ""
          }

          ${
            latestTimeline.length > 0
              ? `<div class="subcard">
                  <div class="subcard-head">
                    <strong>Цепочка событий в мире · Смена ${latest?.shiftNumber ?? state.completedShifts}</strong>
                    <span>Хронология последствий</span>
                  </div>
                  <div class="timeline-list">
                    ${latestTimeline
                      .map(
                        (ev) => `<div class="timeline-item is-${ev.severity}">
                          <strong>${safe(ev.title)}</strong>
                          <span>${safe(ev.detail)}</span>
                        </div>`,
                      )
                      .join("")}
                  </div>
                </div>`
              : ""
          }

          <details class="subcard" ${status.kind === "lost" ? "open" : ""}>
            <summary>
              <strong>Оценка эффективности и расхождения с алгоритмами · Смена ${latest?.shiftNumber ?? state.completedShifts}</strong>
            </summary>
            ${latest ? renderStationAuditSection(latest.auditTrail, latestEval) : "<p class='muted-small'>Нет данных аудита.</p>"}
          </details>

          ${
            history.length > 1
              ? `<details class="subcard">
                  <summary><strong>Последние смены</strong></summary>
                  ${history.slice(0, -1).reverse()
                    .map(
                      (entry) => `
                    <div class="history-block">
                      <strong>Смена ${entry.shiftNumber} (комфорт ${entry.result.comfortBefore} → ${entry.result.comfortAfter}, аварий: ${entry.result.accidents.length})</strong>
                      <div class="causal-grid">
                        <div><span class="causal-tag">01 Дизель и батарея</span><span>${safe(entry.result.causalNotes[0] ?? "")}</span></div>
                        <div><span class="causal-tag">02 Сеть</span><span>${safe(entry.result.causalNotes[1] ?? "")} ${safe(entry.result.causalNotes[2] ?? "")}</span></div>
                        <div><span class="causal-tag">03 Цех</span><span>${safe(entry.result.causalNotes[3] ?? "")}</span></div>
                        <div><span class="causal-tag">04 Штаб</span><span>${safe(entry.result.causalNotes[4] ?? "")}</span></div>
                      </div>
                    </div>`,
                    )
                    .join("")}
                </details>`
              : ""
          }

          <div class="preview-actions">
            ${
              status.kind === "ongoing"
                ? `<button type="button" class="primary-button" data-screen="shift">Перейти к Смене ${state.completedShifts + 1} →</button>`
                : `<button type="button" class="primary-button" data-game-action="restart-mission">Начать новое прохождение</button>`
            }
            <button type="button" class="secondary-button" data-back-to-menu>В меню</button>
          </div>
        </div>
      </section>
    </div>
  `;
}
