import { isAudioMuted } from "../audio/sfx.ts";
import {
  getActiveDieselLoad,
  getSessionConfig,
  type GameSession,
  type StationId,
} from "../app/session.ts";
import { isSurgeScheduled } from "../domain/events.ts";
import {
  FIELD_REPAIR_COST,
  getEnduranceDelivery,
  getEnduranceStage,
  getShiftEvent,
} from "../domain/mission.ts";
import {
  REPAIRABLE_ASSET_LABELS,
  getDamagedAssetKeys,
  getMissionStatus,
  getSolarEnergy,
} from "../domain/model.ts";
import { getAverageVillageHappiness } from "../world/simulation.ts";
import type { WorldSnapshot, WorldState } from "../world/types.ts";
import type { UpgradeId } from "../domain/types.ts";
import type { LearningFeedback } from "../learning/index.ts";
import { renderResultOverlay } from "./app.ts";
import {
  DEFAULT_PRES_DEMO,
  renderPresentationOverlay,
  type PresentationDemoState,
} from "./presentation.ts";
import { renderStartMenu } from "./startMenu.ts";
import { renderStationModal, type ModalMode } from "./stations.ts";
import { renderTutorialModal } from "./tutorial.ts";

export type TimeSpeed = 0 | 1 | 2;
export type DispatcherScreen = "start" | "playing" | "simulating" | "result";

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
  simProgress = 0,
): string {
  if (screen === "start") return "";

  const { state } = snapshot;
  const cfg = getSessionConfig(session);
  const shiftIndex = cfg.endurance?.shiftIndex ?? Math.min(state.completedShifts, (cfg.totalShifts ?? 1) - 1);
  const event = getShiftEvent(shiftIndex, cfg);
  const deliveryShift = shiftIndex + (shiftIndex % 2 === 0 ? 3 : 2);
  const delivery = cfg.endurance && getEnduranceDelivery(deliveryShift);
  const solar = getSolarEnergy(state, cfg);
  const status = getMissionStatus(state, cfg);
  const happy = getAverageVillageHappiness(world);
  const aliveCount = world.npcs.filter((n) => n.alive).length;
  const muted = isAudioMuted();
  const { sessionWave, surgeEvent, surgeChecked } = session.waveState;
  const damagedAssets = getDamagedAssetKeys(state);

  const tasks: Array<{ id: StationId; label: string; done: boolean; stale: boolean }> = [
    { id: "diesel", label: "01 Дизель", done: getActiveDieselLoad(session) !== null && session.batteryConfirmed, stale: Boolean(session.staleStations.diesel) },
    { id: "lagrange", label: "02 Сеть", done: session.allocation !== null, stale: Boolean(session.staleStations.lagrange) },
    { id: "simplex", label: "03 Цех", done: session.productionPlan !== null, stale: Boolean(session.staleStations.simplex) },
    { id: "dp", label: "04 Штаб развития", done: session.dpChoiceConfirmed, stale: Boolean(session.staleStations.dp) },
  ];
  const branchGood = !state.assets.branchDamaged && snapshot.switches.branch && snapshot.switches.residential;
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
            <small>Смена ${shiftIndex + 1}${cfg.endurance ? ` · ${getEnduranceStage(shiftIndex)}` : `/${cfg.totalShifts}`} · ${safe(sessionWave.title)}${surgeEvent ? ` + ⚡ ${safe(surgeEvent.title)}` : ""}</small>
          </div>
        </div>

        <div class="hud-stocks" aria-label="Показатели посёлка">
          <span class="hud-pill is-warn" title="Приоритеты ККТ и погода/расход воды">
            <b>ККТ</b> ${cfg.lagrange.weights.join("/")} · <b>☀</b>+${fmt(solar)} <b>💧</b>−${fmt(event.waterDemand)}
          </span>
          <span class="hud-pill ${state.assets.dieselDamaged || state.assets.batteryDamaged || state.water <= 0.01 ? "is-danger" : ""}">
            <b>F</b> ${state.assets.dieselDamaged ? "ВЗОРВАН" : fmt(state.fuel)} · <b>W</b> ${fmt(state.water)}${cfg.water.storageCapacity ? `/${cfg.water.storageCapacity}` : ""} · <b>B</b> ${state.assets.batteryDamaged ? "ПРОБОЙ" : `${fmt(state.batteryCharge)}/${fmt(state.batteryCapacity, 1)}`}
          </span>
          <span class="hud-pill">
            <b>Склад</b> М/К ${fmt(state.metal, 1)}/${fmt(state.components, 1)} · Каб/Дет ${fmt(state.cable, 1)}/${fmt(state.parts, 1)}
          </span>
          ${delivery ? `<span class="hud-pill" title="До заполнения склада. Топливо +${fmt(delivery.fuel)} · Металл +${delivery.metal} · Компоненты +${delivery.components}">Поставка · смена ${deliveryShift}</span>` : ""}
          <span class="hud-pill ${aliveCount < world.npcs.length ? "is-danger" : state.comfort < 3 ? "is-warn" : "is-ok"}">
            <b>Посёлок</b> Комф. ${state.comfort}/5 · ${aliveCount}/${world.npcs.length} (${happy}%)
          </span>
          <span class="hud-pill ${state.assets.branchDamaged || world.blackout ? "is-danger" : branchGood ? "is-ok" : "is-warn"}">
            <b>Б1–Б2</b> ${state.assets.branchDamaged ? "Обрыв" : branchGood ? "ВКЛ" : "Выкл"}${world.blackout ? " · БЛЭКАУТ" : ""}
          </span>
        </div>

        <div class="hud-actions">
          <div class="time-controls" role="group" aria-label="Управление временем">
            <button type="button" class="hud-btn time-btn${timeSpeed === 0 ? " is-active" : ""}" data-time-speed="0">⏸ Пауза</button>
            <button type="button" class="hud-btn time-btn${timeSpeed === 1 ? " is-active" : ""}" data-time-speed="1">▶ 1x</button>
            <button type="button" class="hud-btn time-btn${timeSpeed === 2 ? " is-active" : ""}" data-time-speed="2">⏩ 2x</button>
          </div>
          <button type="button" class="hud-btn" data-toggle-overview>${world.camera.overview ? "🔍 Приблизить" : "🗺 Вся карта"}</button>
          <button type="button" class="hud-btn" data-open-tutorial>📘 Обучение</button>
          <button type="button" class="hud-btn" data-toggle-mute>${muted ? "🔇" : "🔊"}</button>
          ${session.history.length > 0 && screen !== "simulating" ? `<button type="button" class="hud-btn" data-open-report>Отчёт</button>` : ""}
          ${screen === "playing" && status.kind === "ongoing" && !surgeChecked && isSurgeScheduled(cfg) ? `<button type="button" class="hud-btn" data-trigger-surge>⚡ Новая вводная</button>` : ""}
          <button type="button" class="hud-btn" data-restart-game>Заново</button>
          <button type="button" class="hud-btn" data-back-to-menu>Меню</button>
        </div>
      </header>
    </div>

    ${
      screen === "simulating"
        ? `<div class="hud-bottom">
            <div class="sim-banner">
              <strong>⚡ СМЕНА ${state.completedShifts + 1} В РАБОТЕ · ${Math.min(100, Math.round(simProgress * 100))}%</strong>
              <span>Наблюдайте за реакцией оборудования и посёлка в реальном времени</span>
              <button type="button" class="primary-button" data-skip-simulation>Открыть разбор ▸</button>
            </div>
          </div>`
        : screen === "playing" && status.kind === "ongoing"
          ? `
      <div class="hud-bottom">
        <div class="hud-tasks" aria-label="Станции оптимизации">
          ${tasks
            .map(
              (t) => `<button type="button" class="task-pill${t.done && !t.stale ? " is-done" : ""}" data-open-station="${t.id}">
                <span>${t.stale ? "↻" : t.done ? "✓" : "○"}</span> ${t.label}
              </button>`,
            )
            .join("")}
          <button type="button" class="task-pill task-commit is-ready" data-launch-shift>
            ▶ Запустить смену ${state.completedShifts + 1}
          </button>
        </div>
      </div>

      ${
        placingUpgrade
          ? `<div class="world-alert">
              <span>📍 Кликните по площадке на 2D-карте для установки: <b>${safe(cfg.upgrades[placingUpgrade].name)}</b></span>
              <button type="button" class="secondary-button" data-cancel-placement>Отмена</button>
            </div>`
          : damagedAssets.length > 0
            ? `<div class="world-alert">
                <span>🔧 Повреждены узлы (ремонт: ${fmt(FIELD_REPAIR_COST.cable, 1)} каб. + ${fmt(FIELD_REPAIR_COST.parts, 1)} дет.):</span>
                <div class="pill-row">
                  ${damagedAssets
                    .map(
                      (key) =>
                        `<button type="button" class="chip-button" data-repair-asset="${key}">Починить: ${safe(REPAIRABLE_ASSET_LABELS[key])}</button>`,
                    )
                    .join("")}
                </div>
              </div>`
            : surgeEvent
              ? `<div class="world-toast">
                  <strong>⚡ ${safe(surgeEvent.title)}:</strong> ${safe(surgeEvent.description)}
                </div>`
              : ""
      }

      ${
        selectedNpc
          ? `<div class="villager-card">
              <div class="villager-card-head">
                <strong>${safe(selectedNpc.name)}${selectedNpc.alive ? "" : " (погиб/ла)"}</strong>
                <button type="button" class="icon-close" data-close-villager aria-label="Закрыть карточку">✕</button>
              </div>
              <div class="villager-bars">
                <span><b>Работа:</b> ${safe(selectedNpc.jobTitle)}</span>
                <span><b>Состояние:</b> ${selectedNpc.alive ? safe(activityNames[selectedNpc.activity] ?? selectedNpc.activity) : safe(selectedNpc.causeOfDeath ?? "погиб в аварии")}</span>
                <span><b>Настроение:</b> ${selectedNpc.happiness}%</span>
                ${selectedNpc.alive ? `<span style="color:#e5cfa0;margin-top:4px;font-family:inherit;font-style:italic;">«${safe(selectedNpc.rumor)}»</span>` : ""}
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
  stationFeedbacks: Partial<Record<StationId, LearningFeedback>> = {},
  placedUpgrade: UpgradeId | null = null,
  tutorialOpen = false,
  tutorialStep = 0,
  presentationOpen = false,
  presentationSlide = 0,
  isFullscreen = false,
  presentationDemo: PresentationDemoState = DEFAULT_PRES_DEMO,
  savedShifts: number | null = null,
): string {
  if (presentationOpen) {
    return renderPresentationOverlay(presentationSlide, isFullscreen, presentationDemo);
  }

  if (tutorialOpen) {
    return renderTutorialModal(tutorialStep, screen === "start");
  }

  if (screen === "start") {
    return renderStartMenu(savedShifts);
  }

  if (screen === "result") {
    return renderResultOverlay(session, world);
  }

  if (screen === "simulating") {
    return "";
  }

  return renderStationModal(session, modal, stationFeedbacks, placedUpgrade);
}
