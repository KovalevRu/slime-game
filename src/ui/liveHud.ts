import { isAudioMuted } from "../audio/sfx.ts";
import {
  collectShiftDecisions,
  getActiveDieselLoad,
  type GameSession,
  type StationId,
} from "../app/session.ts";
import { MISSION_CONFIG, getShiftEvent } from "../domain/mission.ts";
import { getMissionStatus } from "../domain/model.ts";
import { getAverageVillageHappiness } from "../world/simulation.ts";
import type { WorldSnapshot, WorldState } from "../world/types.ts";
import type { UpgradeId } from "../domain/types.ts";
import type { LearningFeedback } from "../learning/index.ts";
import { renderResultOverlay } from "./app.ts";
import { renderStationModal, type ModalMode, type StationUiMode } from "./stations.ts";

export type TimeSpeed = 0 | 1 | 2;
export type DispatcherScreen = "start" | "playing" | "result";

function fmt(v: number, digits = 2): string {
  return v.toFixed(digits).replace(".", ",");
}

function safe(v: string): string {
  return v.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

export function renderDispatcherHud(
  session: GameSession,
  world: WorldState,
  snapshot: WorldSnapshot,
  screen: DispatcherScreen,
  timeSpeed: TimeSpeed,
  tasksExpanded: boolean,
): string {
  if (screen === "start") return "";

  const { state } = session;
  const event = getShiftEvent(Math.min(state.completedShifts, MISSION_CONFIG.totalShifts - 1));
  const status = getMissionStatus(state);
  const happy = getAverageVillageHappiness(world);
  const muted = isAudioMuted();

  const tasks: Array<{ id: StationId; label: string; done: boolean }> = [
    { id: "diesel", label: "01 Дизель", done: getActiveDieselLoad(session) !== null },
    { id: "lagrange", label: "02 Сеть", done: session.lagrangeSession.phase === "complete" },
    { id: "simplex", label: "03 Цех", done: session.productionPlan !== null },
    { id: "dp", label: "04 Штаб развития", done: session.dpSession.complete },
  ];
  const doneCount = tasks.filter((t) => t.done).length;
  const needsPlacement =
    session.dpSession.complete &&
    session.recoveryAction !== null &&
    snapshot.placedUpgrade !== session.recoveryAction;
  const ready = collectShiftDecisions(session) !== null && !needsPlacement;
  const branchGood = !state.assets.branchDamaged && session.switches.branch && session.switches.residential;
  const needsBranchClose = !state.assets.branchDamaged && !session.switches.branch && status.kind === "ongoing";
  const selectedNpc = world.selectedNpcId
    ? world.npcs.find((n) => n.id === world.selectedNpcId) ?? null
    : null;
  const placingUpgrade = snapshot.placingUpgrade;

  const activityNames: Record<string, string> = {
    working: "Работает на участке",
    resting: "Отдыхает в посёлке",
    hauling: "Переносит материалы",
    chilling: "Ждёт подключения света",
  };

  return `
    <div class="hud-top-stack">
      <header class="hud-top">
        <div class="hud-brand">
          <span class="brand-dot" aria-hidden="true"></span>
          <div>
            <strong>Последняя линия</strong>
            <small>${safe(event.title)} · ${safe(event.weatherLabel)}</small>
          </div>
        </div>

        <div class="hud-stocks" aria-label="Показатели посёлка">
          <span class="hud-pill ${state.fuel < 0.25 ? "is-danger" : ""}"><b>Топливо F</b> ${fmt(state.fuel)}</span>
          <span class="hud-pill ${state.water < 1.5 ? "is-danger" : "is-ok"}"><b>Вода W</b> ${fmt(state.water)}</span>
          <span class="hud-pill"><b>М/К</b> ${fmt(state.metal, 1)} / ${fmt(state.components, 1)}</span>
          <span class="hud-pill"><b>Каб/Дет</b> ${fmt(state.cable, 1)} / ${fmt(state.parts, 1)}</span>
          <span class="hud-pill"><b>Батарея B</b> ${fmt(state.batteryCharge)}/${fmt(state.batteryCapacity, 1)}</span>
          <span class="hud-pill ${state.comfort < 3 ? "is-warn" : "is-ok"}"><b>Комфорт</b> ${state.comfort}/5</span>
          <span class="hud-pill ${happy >= 70 ? "is-ok" : happy < 45 ? "is-danger" : "is-warn"}"><b>Настроение</b> ${happy}%</span>
          <span class="hud-pill ${snapshot.overloaded ? "is-danger" : "is-ok"}">
            <b>Сеть</b> ${fmt(snapshot.allocation.residential + snapshot.allocation.pump + snapshot.allocation.workshop)} кВт
          </span>
          <span class="hud-pill ${state.assets.branchDamaged ? "is-danger" : branchGood ? "is-ok" : "is-warn"}">
            <b>Б1–Б2</b> ${state.assets.branchDamaged ? "Обрыв" : branchGood ? "Запитано" : "Выкл"}
          </span>
        </div>

        <div class="hud-actions">
          <div class="time-controls" role="group" aria-label="Управление временем">
            <button type="button" class="hud-btn time-btn${timeSpeed === 0 ? " is-active" : ""}" data-time-speed="0">⏸ Пауза</button>
            <button type="button" class="hud-btn time-btn${timeSpeed === 1 ? " is-active" : ""}" data-time-speed="1">▶ 1x</button>
            <button type="button" class="hud-btn time-btn${timeSpeed === 2 ? " is-active" : ""}" data-time-speed="2">⏩ 2x</button>
          </div>
          <button type="button" class="hud-btn" data-toggle-overview>${world.camera.overview ? "🔍 Приблизить" : "🗺 Вся карта"}</button>
          <button type="button" class="hud-btn" data-toggle-mute>${muted ? "🔇" : "🔊"}</button>
          <a class="hud-link" href="./guide.html" target="_blank" rel="noopener">Памятка ↗</a>
          ${session.history.length > 0 ? `<button type="button" class="hud-btn" data-open-report>Отчёт</button>` : ""}
          ${status.kind === "ongoing" ? `<button type="button" class="hud-btn${ready ? " hud-btn-accent" : ""}" data-open-preview>Применить план ▸</button>` : ""}
          <button type="button" class="hud-btn" data-restart-game>Заново</button>
        </div>
      </header>

      ${
        screen === "playing" && status.kind === "ongoing"
          ? `<aside class="quest-tracker quest-tracker-right${tasksExpanded ? "" : " is-collapsed"}" aria-label="Задачи смены">
              <button type="button" class="quest-toggle" data-toggle-tasks>
                <span class="quest-title">ЗАДАЧИ СМЕНЫ ${state.completedShifts + 1} (${doneCount}/4)</span>
                <span>${tasksExpanded ? "▴" : "▾"}</span>
              </button>
              ${
                tasksExpanded
                  ? `<div class="quest-list">
                      ${tasks
                        .map(
                          (t) => `<button type="button" class="quest-item-btn ${t.done ? "is-done" : ""}" data-open-station="${t.id}">
                            ${t.done ? "✓" : "○"} ${t.label}
                          </button>`,
                        )
                        .join("")}
                      ${
                        session.dpSession.complete && session.recoveryAction !== null
                          ? `<button type="button" class="quest-item-btn ${!needsPlacement ? "is-done" : ""}" data-start-placement="${session.recoveryAction}">
                              ${!needsPlacement ? "✓" : "○"} Поставить на 2D-карту
                            </button>`
                          : ""
                      }
                      <div class="quest-meta">Скорость: <b>${timeSpeed === 0 ? "Пауза" : `${timeSpeed}x`}</b> · Устойчивость: <b>${state.resilienceScore}</b></div>
                    </div>`
                  : ""
              }
            </aside>`
          : ""
      }
    </div>

    ${
      screen === "playing" && status.kind === "ongoing"
        ? `
      <div class="hud-bottom">
        <div class="hud-tasks" aria-label="Станции оптимизации">
          ${tasks
            .map(
              (t) => `<button type="button" class="task-pill${t.done ? " is-done" : ""}" data-open-station="${t.id}">
                <span>${t.done ? "✓" : "○"}</span> ${t.label}
              </button>`,
            )
            .join("")}
          <button type="button" class="task-pill task-commit${ready ? " is-ready" : ""}" data-open-preview>
            ${ready ? "▶ Применить и завершить смену" : "Прогноз смены"}
          </button>
        </div>

        <div class="hud-controls-hint">
          <span><b>Пауза / 1x / 2x</b> — время</span>
          <span><b>Мышь / Колесо / WASD</b> — карта</span>
          <span><b>Клик по зданию</b> — пульт</span>
          <span><b>Esc</b> — закрыть</span>
        </div>
      </div>

      ${
        placingUpgrade
          ? `<div class="world-alert">
              <span>📍 Кликните по подсвеченной площадке на 2D-карте для установки: <b>${safe(MISSION_CONFIG.upgrades[placingUpgrade].name)}</b></span>
              <button type="button" class="secondary-button" data-cancel-placement>Отмена</button>
            </div>`
          : needsBranchClose
            ? `<div class="world-alert">
                <span>Ответвление Б1–Б2 отремонтировано! Включите рубильник на опоре или в окне 02 Сеть:</span>
                <button type="button" class="primary-button" data-toggle-switch="branch">Включить Б1–Б2</button>
              </div>`
            : ""
      }

      ${
        selectedNpc
          ? `<div class="villager-card">
              <div class="villager-card-head">
                <strong>${safe(selectedNpc.name)}</strong>
                <button type="button" class="icon-close" data-close-villager aria-label="Закрыть карточку">✕</button>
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
    `
        : ""
    }
  `;
}

export function renderDispatcherOverlay(
  session: GameSession,
  world: WorldState,
  screen: DispatcherScreen,
  modal: ModalMode,
  stationModes: Record<StationId, StationUiMode>,
  stationFeedbacks: Partial<Record<StationId, LearningFeedback>> = {},
  placedUpgrade: UpgradeId | null = null,
): string {
  if (screen === "start") {
    return `
      <div class="start-backdrop">
        <section class="start-card panel" role="dialog" aria-modal="true" aria-label="Стартовый экран">
          <p class="eyebrow">ПОСЛЕДНЯЯ ЛИНИЯ · СИМУЛЯТОР ДИСПЕТЧЕРА</p>
          <h1>Последняя линия</h1>
          <p class="start-desc">
            Вы — инженер-диспетчер автономного посёлка, восстанавливающегося после шторма.
            Управляйте временем (<b>Пауза / 1x / 2x</b>), последовательно решайте 4 связанные задачи оптимизации
            (Пиявского–Шуберта, Лагранжа/ККТ, Симплекс, Беллмана), восстанавливайте линию к домам Б1–Б2 и развивайте инфраструктуру за 2 смены.
          </p>
          <div class="start-hints">
            <span><b>Пауза / 1x / 2x</b> — спокойный расчёт и наблюдение</span>
            <span><b>Мышь / Колесо / WASD</b> — обзор 2D-карты</span>
            <span><b>Клик по зданию</b> — пульт станции 01–04</span>
          </div>
          <div class="preview-actions">
            <button type="button" class="primary-button start-btn" data-start-game>Открыть пульт диспетчера ▶</button>
          </div>
        </section>
      </div>
    `;
  }

  if (screen === "result") {
    return renderResultOverlay(session, world);
  }

  return renderStationModal(session, modal, stationModes, stationFeedbacks, placedUpgrade);
}
