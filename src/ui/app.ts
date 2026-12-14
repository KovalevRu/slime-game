import {
  collectShiftDecisions,
  getActiveDieselLoad,
  type GameSession,
  type StationId,
} from "../app/session.ts";
import { MISSION_CONFIG, getShiftEvent } from "../domain/mission.ts";
import { getMissionStatus } from "../domain/model.ts";
import { getAverageVillageHappiness } from "../world/simulation.ts";
import type { WorldState } from "../world/types.ts";
import { renderStationModal, type ModalMode } from "./stations.ts";

export type Screen = "mission" | "shift" | "result";

function fmt(v: number, digits = 2): string {
  return v.toFixed(digits).replace(".", ",");
}

function safe(v: string): string {
  return v.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

export function renderHud(session: GameSession, screen: Screen, world: WorldState): string {
  const { state } = session;
  const event = getShiftEvent(Math.min(state.completedShifts, MISSION_CONFIG.totalShifts - 1));
  const status = getMissionStatus(state);
  const avgHappiness = getAverageVillageHappiness(world);

  const tasks: Array<{ id: StationId; label: string; done: boolean }> = [
    { id: "diesel", label: "01 Дизель", done: getActiveDieselLoad(session) !== null },
    { id: "lagrange", label: "02 Сеть", done: session.lagrangeSession.phase === "complete" },
    { id: "simplex", label: "03 Цех", done: session.productionPlan !== null },
    { id: "dp", label: "04 Ремонт", done: session.dpSession.complete },
  ];
  const ready = collectShiftDecisions(session) !== null;
  const needsBranchClose = !state.assets.branchDamaged && !session.switches.branch && status.kind === "ongoing";

  const selectedNpc = world.selectedNpcId
    ? world.npcs.find((n) => n.id === world.selectedNpcId) ?? null
    : null;

  const activityNames: Record<string, string> = {
    working: "Работает на участке",
    resting: "Отдыхает в посёлке",
    hauling: "Переносит материалы",
    chilling: "Ждёт подключения света",
  };

  return `
    <header class="hud-top">
      <div class="hud-brand">
        <span class="brand-dot" aria-hidden="true"></span>
        <div>
          <strong>Последняя линия</strong>
          <small>${safe(event.title)} · ${safe(event.weatherLabel)}</small>
        </div>
      </div>

      <div class="hud-stocks" aria-label="Запасы посёлка">
        <span class="hud-pill"><b>Топливо</b> ${fmt(state.fuel)}</span>
        <span class="hud-pill"><b>Вода</b> ${fmt(state.water)} <small>/ ≥1,5</small></span>
        <span class="hud-pill"><b>Батарея</b> ${fmt(state.batteryCharge)}/${fmt(state.batteryCapacity, 1)}</span>
        <span class="hud-pill"><b>Комфорт</b> ${state.comfort}/5</span>
        <span class="hud-pill ${avgHappiness >= 70 ? "is-ok" : avgHappiness < 45 ? "is-danger" : "is-warn"}"><b>Счастье</b> ${avgHappiness}%</span>
        <span class="hud-pill"><b>Склад</b> М:${fmt(state.metal, 1)} К:${fmt(state.components, 1)} Каб:${fmt(state.cable, 1)} Зап:${fmt(state.parts, 1)}</span>
        <span class="hud-pill ${state.assets.branchDamaged ? "is-danger" : session.switches.branch ? "is-ok" : "is-warn"}">
          <b>Линия</b> ${state.assets.branchDamaged ? "Обрыв" : session.switches.branch ? "Запитана" : "Выкл."}
        </span>
      </div>

      <div class="hud-actions">
        <button type="button" class="hud-btn" data-screen="mission">Брифинг</button>
        <a class="hud-link" href="./guide.html" target="_blank" rel="noopener">Памятка ↗</a>
        ${session.history.length > 0 ? `<button type="button" class="hud-btn" data-screen="result">Отчёт</button>` : ""}
        <button type="button" class="hud-btn" data-game-action="restart-mission">Заново</button>
      </div>
    </header>

    ${
      screen === "shift" && status.kind === "ongoing"
        ? `
      <div class="hud-bottom">
        <div class="hud-tasks" aria-label="Консоли смены">
          ${tasks
            .map(
              (t) => `<button type="button" class="task-pill${t.done ? " is-done" : ""}" data-open-station="${t.id}">
                <span>${t.done ? "✓" : "○"}</span> ${t.label}
              </button>`,
            )
            .join("")}
          <button type="button" class="task-pill task-commit${ready ? " is-ready" : ""}" data-open-preview>
            ${ready ? "▶ Запустить смену" : "Предпросмотр смены"}
          </button>
        </div>

        <div class="hud-controls-hint">
          <span><b>WASD</b> — бегать</span>
          <span><b>E / Клик по зданию</b> — пульт</span>
          <span><b>Клик по жителю</b> — дела и еда</span>
        </div>
      </div>
      ${
        selectedNpc
          ? `<div class="villager-card">
              <div class="villager-card-head">
                <strong>${safe(selectedNpc.name)}</strong>
                <button type="button" class="icon-close" data-close-villager aria-label="Закрыть карточку жителя">✕</button>
              </div>
              <div class="villager-bars">
                <span><b>Работа:</b> ${safe(selectedNpc.jobTitle)}</span>
                <span><b>Занятие:</b> ${activityNames[selectedNpc.activity] ?? selectedNpc.activity}</span>
                <span><b>Настроение:</b> ${selectedNpc.happiness}%</span>
                <span style="color:#e5cfa0;margin-top:4px;font-family:inherit;font-style:italic;">«${safe(selectedNpc.rumor)}»</span>
              </div>
            </div>`
          : ""
      }
      ${
        needsBranchClose
          ? `<div class="world-alert">
              <span>Ответвление отремонтировано! Подойдите к столбу у жилых блоков или нажмите:</span>
              <button type="button" class="primary-button" data-toggle-switch="branch">Включить ответвление</button>
            </div>`
          : ""
      }
      ${
        session.shiftDiffs.length > 0 && state.completedShifts === 1
          ? `<div class="world-toast">
              <strong>Смена 2 началась:</strong> ${safe(session.shiftDiffs.slice(0, 3).join(" · "))}
            </div>`
          : ""
      }
    `
        : ""
    }
  `;
}

function renderMissionBriefing(session: GameSession): string {
  return `
    <div class="modal-backdrop">
      <section class="modal-dialog modal-briefing panel" role="dialog" aria-modal="true" aria-label="Миссия После шторма">
        <p class="eyebrow">МИССИЯ · ПОСЛЕ ШТОРМА · 2 СМЕНЫ</p>
        <h1>Посёлок ждёт электричества</h1>
        <p class="intro-copy">
          Шторм оборвал ответвление к двум жилым блокам. Вы — дежурный инженер.
          Бегайте по посёлку (<strong>WASD</strong> или клик по земле), подходите к станциям, столовой и рубильникам, нажимайте <strong>E</strong> для настройки оборудования.
          Ошибки в расчётах вызывают короткие замыкания и взрывы на объектах!
        </p>
        <div class="briefing-goals">
          <div><span>Цель 1</span><strong>Починить и включить ответвление</strong></div>
          <div><span>Цель 2</span><strong>Удержать воду ≥ 1,5 и комфорт ≥ 3</strong></div>
          <div><span>Цель 3</span><strong>Накормить и порадовать жителей</strong></div>
        </div>
        <div class="preview-actions">
          <button type="button" class="primary-button" data-screen="shift">
            ${session.state.completedShifts === 0 ? "Выйти в посёлок (Смена 1) →" : "Продолжить смену →"}
          </button>
          <a class="secondary-button" href="./guide.html" target="_blank" rel="noopener">Памятка</a>
        </div>
      </section>
    </div>
  `;
}

export function renderResultOverlay(session: GameSession, world: WorldState): string {
  const { state, history, learning } = session;
  const status = getMissionStatus(state);

  const reasonLabels: Record<string, string> = {
    "water-depleted": "запас воды полностью исчерпан",
    "water-below-target": "запас воды на финише меньше целевого порога 1,5",
    "comfort-too-low": "комфорт посёлка упал ниже критического минимума 2",
    "comfort-below-target": "комфорт на финише меньше целевого уровня 3",
    "fuel-depleted": "топливо полностью исчерпано",
    "diesel-infeasible": "топлива недостаточно для минимального запуска дизель-генератора",
    "branch-still-damaged": "ответвление к двум жилым блокам осталось оборванным",
    "branch-disconnected": "ответвление не было подключено выключателем во второй смене",
    "mission-succeeded": "ответвление восстановлено, вода, тепло и счастье жителей удержаны",
  };

  const totalHints = Object.values(learning).reduce((s, l) => s + l.hintsUsed, 0);
  const totalErrors = Object.values(learning).reduce((s, l) => s + l.errorCount, 0);
  const avgHappiness = getAverageVillageHappiness(world);

  return `
    <div class="modal-backdrop">
      <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="Итоги смены">
        <header class="modal-header">
          <div>
            <p class="eyebrow">ОТЧЁТ ПОСЁЛКА · СМЕНА ${state.completedShifts} ИЗ ${MISSION_CONFIG.totalShifts}</p>
            <h2>${
              status.kind === "won"
                ? "Победа: свет вернулся во все дома!"
                : status.kind === "lost"
                  ? "Авария: электроснабжение сорвано"
                  : "Смена завершена — посёлок переходит к следующей"
            }</h2>
          </div>
          ${status.kind === "ongoing" ? `<button type="button" class="icon-close" data-screen="shift" aria-label="Продолжить">✕</button>` : ""}
        </header>
        <div class="modal-body report-panel">
          <p class="intro-copy">${safe(status.reason ? reasonLabels[status.reason] ?? "" : "Жители и объекты получили новое состояние сети.")}</p>

          <div class="report-summary">
            <div><span>Ответвление</span><strong>${state.assets.branchDamaged ? "Обрыв" : session.switches.branch ? "Запитано" : "Выкл."}</strong></div>
            <div><span>Вода</span><strong>${fmt(state.water)} (цель ≥ 1,5)</strong></div>
            <div><span>Комфорт</span><strong>${state.comfort} / 5 (цель ≥ 3)</strong></div>
            <div><span>Счастье жителей</span><strong>${avgHappiness}%</strong></div>
          </div>

          <div class="subcard">
            <div class="subcard-head">
              <strong>Самостоятельность по методам</strong>
              <span>Аварий/ошибок: ${totalErrors} · Подсказок: ${totalHints}</span>
            </div>
            <div class="report-summary">
              <div><span>Ломаные</span><strong>попыток ${learning.diesel.attempts.length}, подсказок ${learning.diesel.hintsUsed}</strong></div>
              <div><span>Лагранж</span><strong>попыток ${learning.lagrange.attempts.length}, подсказок ${learning.lagrange.hintsUsed}</strong></div>
              <div><span>Симплекс</span><strong>попыток ${learning.simplex.attempts.length}, подсказок ${learning.simplex.hintsUsed}</strong></div>
              <div><span>DP</span><strong>попыток ${learning.dp.attempts.length}, подсказок ${learning.dp.hintsUsed}</strong></div>
            </div>
          </div>

          <div class="subcard">
            <div class="subcard-head"><strong>Что изменилось после ваших решений · Хроника смен</strong><span>Связь 01 → 02 → 03 → 04</span></div>
            ${history
              .map(
                (entry) => `
              <div class="history-block">
                <strong>Смена ${entry.shiftNumber} (устойчивость +${entry.result.resilienceGained}, комфорт ${entry.result.comfortBefore} → ${entry.result.comfortAfter})</strong>
                <div class="causal-grid">
                  <div><span class="causal-tag">01 Дизель и бюджет</span><span>${safe(entry.result.causalNotes[0] ?? "")} ${safe(entry.result.causalNotes[1] ?? "")}</span></div>
                  <div><span class="causal-tag">02 Сеть → Вода и Цех</span><span>${safe(entry.result.causalNotes[2] ?? "")}</span></div>
                  <div><span class="causal-tag">03 Цех (Симплекс)</span><span>${safe(entry.result.causalNotes[3] ?? "")}</span></div>
                  <div><span class="causal-tag">04 Штаб (Беллман)</span><span>${safe(entry.result.causalNotes[4] ?? "")}</span></div>
                </div>
                ${entry.diffs.length > 0 ? `<ul class="compact-list">${entry.diffs.slice(4).map((d) => `<li>${safe(d)}</li>`).join("")}</ul>` : ""}
              </div>`,
              )
              .join("")}
          </div>

          <div class="preview-actions">
            ${
              status.kind === "ongoing"
                ? `<button type="button" class="primary-button" data-screen="shift">Продолжить в посёлке (Смена ${state.completedShifts + 1}) →</button>`
                : `<button type="button" class="primary-button" data-game-action="restart-mission">Пройти миссию заново</button>`
            }
          </div>
        </div>
      </section>
    </div>
  `;
}

export function renderOverlayLayer(
  session: GameSession,
  screen: Screen,
  modal: ModalMode,
  world: WorldState,
): string {
  if (screen === "mission") return renderMissionBriefing(session);
  if (screen === "result") return renderResultOverlay(session, world);
  return renderStationModal(session, modal);
}
