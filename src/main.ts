import "./styles.css";
import {
  playEngineProbeSound,
  playSparkSound,
  playSuccessSound,
  playSwitchSound,
  setMusicMode,
  startSoundtrack,
  toggleAudioMute,
} from "./audio/sfx.ts";
import {
  applyLagrangeWheel,
  applySuboptimalDiesel,
  chooseNightWorkOrder,
  clearShiftPreview,
  collectShiftDecisions,
  commitCurrentShift,
  confirmDpSetup,
  confirmSimplexSetup,
  createGameSession,
  previewCurrentShift,
  probeDieselThrottle,
  requestStationHint,
  resetCurrentStation,
  selectDieselPointDraft,
  selectRecoveryAction,
  selectSimplexCellDraft,
  setActiveStation,
  setBatteryDelta,
  setDraftLambda,
  setLagrangeAllocationDirect,
  startWorkshopCraft,
  stepWorkshopBottleneck,
  submitDieselParameters,
  submitDieselSample,
  submitDpRow,
  submitLagrangeStep,
  submitProductionPlan,
  submitSimplexPivot,
  toggleLineSwitch,
  type GameSession,
  type StationId,
} from "./app/session.ts";
import { MISSION_CONFIG } from "./domain/mission.ts";
import { getDieselInterval, getEnergyCaps, getMissionStatus } from "./domain/model.ts";
import type { LineSwitchId, RecoveryAction, UpgradeId } from "./domain/types.ts";
import type { LearningFeedback } from "./learning/index.ts";
import { dieselCost } from "./algorithms/index.ts";
import {
  renderDispatcherHud,
  renderDispatcherOverlay,
  type DispatcherScreen,
  type TimeSpeed,
} from "./ui/liveHud.ts";
import type { ModalMode, StationUiMode } from "./ui/stations.ts";
import { renderWorldCanvas } from "./world/renderer.ts";
import {
  addFloatingCallout,
  createWorldState,
  focusCameraOnPoint,
  panCameraBy,
  screenToWorld,
  setOverviewCamera,
  updateLiveWorld,
  zoomCameraAt,
} from "./world/simulation.ts";
import { VIEW_HEIGHT, VIEW_WIDTH, type InputState } from "./world/types.ts";
import { BUILD_SLOTS, BUILDING_ZONES, SWITCH_POLES } from "./world/villageLayout.ts";
import { buildWorldSnapshot } from "./world/worldHooks.ts";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("Не найден корневой элемент #app.");

root.innerHTML = `
  <div class="game-viewport">
    <canvas id="village-canvas" width="${VIEW_WIDTH}" height="${VIEW_HEIGHT}" aria-label="Последняя линия 2D"></canvas>
    <div id="hud-layer"></div>
    <div id="overlay-layer"></div>
  </div>
`;

const canvas = document.querySelector<HTMLCanvasElement>("#village-canvas")!;
const ctx = canvas.getContext("2d")!;
const hudLayer = document.querySelector<HTMLElement>("#hud-layer")!;
const overlayLayer = document.querySelector<HTMLElement>("#overlay-layer")!;

let session: GameSession = createGameSession();
let world = createWorldState();
let screen: DispatcherScreen = "start";
let activeModal: ModalMode = null;
let timeSpeed: TimeSpeed = 1;
let tasksExpanded = true;
let craftAnimProgress = 0;
let placingUpgrade: UpgradeId | null = null;
let placedUpgrade: UpgradeId | null = null;

let stationFeedbacks: Partial<Record<StationId, LearningFeedback>> = {};

const stationModes: Record<StationId, StationUiMode> = {
  diesel: "interactive",
  lagrange: "interactive",
  simplex: "interactive",
  dp: "interactive",
};

const input: InputState = { keys: new Set<string>() };

function getCraftProgress(): number | null {
  return session.productionPlan !== null ? craftAnimProgress : null;
}

function syncStationFeedback(station: StationId = session.activeStation): void {
  stationFeedbacks[station] = session.lastFeedback;
}

function renderUi(): void {
  const snapshot = buildWorldSnapshot(session, getCraftProgress(), placingUpgrade, placedUpgrade);
  hudLayer.innerHTML = renderDispatcherHud(session, world, snapshot, screen, timeSpeed, tasksExpanded);
  overlayLayer.innerHTML = renderDispatcherOverlay(
    session,
    world,
    screen,
    activeModal,
    stationModes,
    stationFeedbacks,
    placedUpgrade,
  );
}

function openStation(station: StationId): void {
  session = setActiveStation(session, station);
  activeModal = station;
  input.keys.clear();
  renderUi();
}

function openPreview(): void {
  if (collectShiftDecisions(session) !== null && !session.shiftPreview) {
    session = previewCurrentShift(session);
  }
  activeModal = "preview";
  input.keys.clear();
  renderUi();
}

function closeModal(): void {
  if (activeModal === null) return;
  activeModal = null;
  renderUi();
}

function handleSwitchToggle(id: LineSwitchId): void {
  const prevDamaged = session.state.assets.branchDamaged;
  session = toggleLineSwitch(session, id);
  if (id === "branch" && prevDamaged) {
    playSparkSound();
    addFloatingCallout(world, 1175, 215, "Обрыв Б1–Б2: восстановите через Штаб развития", "#ffcabf");
  } else {
    playSwitchSound(session.switches[id]);
  }
  renderUi();
}

let soundtrackBooted = false;
function ensureSoundtrack(): void {
  if (!soundtrackBooted) {
    soundtrackBooted = true;
    startSoundtrack();
    if (screen === "start") {
      setMusicMode("none");
    }
  }
}

function canvasToScreenCoords(clientX: number, clientY: number): { sx: number; sy: number } {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / VIEW_WIDTH, rect.height / VIEW_HEIGHT);
  const drawW = VIEW_WIDTH * scale;
  const drawH = VIEW_HEIGHT * scale;
  const offsetX = (rect.width - drawW) / 2;
  const offsetY = (rect.height - drawH) / 2;
  return {
    sx: ((clientX - rect.left - offsetX) / drawW) * VIEW_WIDTH,
    sy: ((clientY - rect.top - offsetY) / drawH) * VIEW_HEIGHT,
  };
}

function updateHoverState(wx: number, wy: number): void {
  let slotId: UpgradeId | null = null;
  for (const slot of BUILD_SLOTS) {
    if (
      wx >= slot.x - slot.w / 2 &&
      wx <= slot.x + slot.w / 2 &&
      wy >= slot.y - slot.h / 2 &&
      wy <= slot.y + slot.h / 2
    ) {
      slotId = slot.id;
      break;
    }
  }

  let poleId: LineSwitchId | null = null;
  if (!slotId) {
    for (const pole of SWITCH_POLES) {
      if (Math.hypot(wx - pole.x, wy - pole.y) <= 24) {
        poleId = pole.id;
        break;
      }
    }
  }

  let zoneId: string | null = null;
  if (!slotId && !poleId) {
    for (const zone of BUILDING_ZONES) {
      if (
        zone.station !== null &&
        wx >= zone.x - zone.w / 2 &&
        wx <= zone.x + zone.w / 2 &&
        wy >= zone.y - zone.h / 2 &&
        wy <= zone.y + zone.h / 2
      ) {
        zoneId = zone.id;
        break;
      }
    }
  }

  world.hoveredSlotId = slotId;
  world.hoveredPoleId = poleId;
  world.hoveredZoneId = zoneId;
  const overNpc = world.npcs.some((npc) => Math.hypot(wx - npc.x, wy - npc.y) <= 26);
  canvas.style.cursor = slotId || poleId || zoneId || overNpc ? "pointer" : "grab";
}

function handleMapClick(wx: number, wy: number): void {
  if (screen !== "playing" || activeModal !== null) return;

  for (const slot of BUILD_SLOTS) {
    if (
      wx >= slot.x - slot.w / 2 &&
      wx <= slot.x + slot.w / 2 &&
      wy >= slot.y - slot.h / 2 &&
      wy <= slot.y + slot.h / 2
    ) {
      if (placingUpgrade !== null) {
        if (slot.id === placingUpgrade) {
          placedUpgrade = placingUpgrade;
          placingUpgrade = null;
          playSuccessSound();
          addFloatingCallout(
            world,
            slot.x,
            slot.y - 36,
            `✓ Построено: ${slot.shortLabel} (Смена ${session.state.completedShifts + 2})`,
            "#d6ecc8",
          );
          renderUi();
        } else {
          playSparkSound();
          addFloatingCallout(
            world,
            slot.x,
            slot.y - 28,
            `Эта площадка для «${slot.shortLabel}» — выберите подсвеченный слот`,
            "#ffcabf",
          );
        }
        return;
      }
      openStation("dp");
      return;
    }
  }

  if (placingUpgrade === "repair" && Math.hypot(wx - 1175, wy - 220) <= 64) {
    const repairSlot = BUILD_SLOTS.find((s) => s.id === "repair")!;
    placedUpgrade = "repair";
    placingUpgrade = null;
    playSuccessSound();
    addFloatingCallout(world, repairSlot.x, repairSlot.y - 36, "✓ Опора Б1–Б2 установлена!", "#d6ecc8");
    renderUi();
    return;
  }

  for (const npc of world.npcs) {
    if (Math.hypot(wx - npc.x, wy - npc.y) <= 26) {
      world.selectedNpcId = world.selectedNpcId === npc.id ? null : npc.id;
      if (world.selectedNpcId) {
        npc.bubbleText = npc.rumor;
        npc.bubbleTimer = 4.0;
      }
      renderUi();
      return;
    }
  }

  for (const pole of SWITCH_POLES) {
    if (Math.hypot(wx - pole.x, wy - pole.y) <= 26) {
      handleSwitchToggle(pole.id);
      return;
    }
  }

  for (const zone of BUILDING_ZONES) {
    if (
      zone.station !== null &&
      wx >= zone.x - zone.w / 2 &&
      wx <= zone.x + zone.w / 2 &&
      wy >= zone.y - zone.h / 2 &&
      wy <= zone.y + zone.h / 2
    ) {
      openStation(zone.station);
      return;
    }
  }

  if (world.selectedNpcId !== null) {
    world.selectedNpcId = null;
    renderUi();
  }
}

let isDraggingMap = false;
let dragMoved = false;
let dragLastClientX = 0;
let dragLastClientY = 0;
let dragStartClientX = 0;
let dragStartClientY = 0;

canvas.addEventListener("pointerdown", (event: PointerEvent) => {
  ensureSoundtrack();
  if (event.button !== 0 || screen !== "playing" || activeModal !== null) return;
  isDraggingMap = true;
  dragMoved = false;
  dragStartClientX = event.clientX;
  dragStartClientY = event.clientY;
  dragLastClientX = event.clientX;
  dragLastClientY = event.clientY;
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", (event: PointerEvent) => {
  if (screen !== "playing" || activeModal !== null) return;

  if (isDraggingMap) {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / VIEW_WIDTH, rect.height / VIEW_HEIGHT);
    const dxScreen = (event.clientX - dragLastClientX) / scale;
    const dyScreen = (event.clientY - dragLastClientY) / scale;
    dragLastClientX = event.clientX;
    dragLastClientY = event.clientY;

    if (Math.hypot(event.clientX - dragStartClientX, event.clientY - dragStartClientY) > 6) {
      dragMoved = true;
    }

    if (dragMoved) {
      panCameraBy(world, -dxScreen, -dyScreen);
      canvas.style.cursor = "grabbing";
    }
    return;
  }

  const { sx, sy } = canvasToScreenCoords(event.clientX, event.clientY);
  const { x: wx, y: wy } = screenToWorld(world, sx, sy);
  updateHoverState(wx, wy);
});

canvas.addEventListener("pointerup", (event: PointerEvent) => {
  if (!isDraggingMap) return;
  isDraggingMap = false;
  if (canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId);
  }
  const { sx, sy } = canvasToScreenCoords(event.clientX, event.clientY);
  const { x: wx, y: wy } = screenToWorld(world, sx, sy);
  updateHoverState(wx, wy);

  if (!dragMoved) {
    handleMapClick(wx, wy);
  }
});

canvas.addEventListener("pointercancel", () => {
  isDraggingMap = false;
  dragMoved = false;
});

canvas.addEventListener(
  "wheel",
  (event: WheelEvent) => {
    if (screen !== "playing" || activeModal !== null) return;
    event.preventDefault();
    const { sx, sy } = canvasToScreenCoords(event.clientX, event.clientY);
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    const wasOverview = world.camera.overview;
    zoomCameraAt(world, sx, sy, factor);
    if (wasOverview !== world.camera.overview) {
      renderUi();
    }
  },
  { passive: false },
);

window.addEventListener("keydown", (event: KeyboardEvent) => {
  ensureSoundtrack();
  const activeTag = document.activeElement?.tagName;
  if (activeTag === "INPUT" || activeTag === "SELECT") return;

  if (event.key === "Escape" && activeModal !== null) {
    event.preventDefault();
    closeModal();
    return;
  }

  input.keys.add(event.code);
});

window.addEventListener("keyup", (event: KeyboardEvent) => {
  input.keys.delete(event.code);
});

window.addEventListener("blur", () => {
  input.keys.clear();
  isDraggingMap = false;
});

function updateLiveLagrangeSliderReadout(): void {
  const lam = session.draftLambda;
  const caps = getEnergyCaps(session.switches);
  const res = caps.residential > 0 ? Math.min(caps.residential, Math.max(0, 5 / lam - 1)) : 0;
  const pump = caps.pump > 0 ? Math.min(caps.pump, Math.max(0, 4 / lam - 1)) : 0;
  const work = caps.workshop > 0 ? Math.min(caps.workshop, Math.max(0, 3 / lam - 1)) : 0;
  const sum = res + pump + work;
  const utilityVal = 5 * Math.log1p(res) + 4 * Math.log1p(pump) + 3 * Math.log1p(work);
  const budget =
    MISSION_CONFIG.diesel.baseEnergy +
    MISSION_CONFIG.diesel.energyPerLoad *
      (session.dieselSuboptimalLoad ?? session.dieselSession.best?.x ?? getDieselInterval(session.state).minimum) +
    (getMissionStatus(session.state).kind === "ongoing"
      ? (session.state.completedShifts === 0 ? 1.5 : 0.5) + (session.state.assets.inverterUpgraded ? 0.5 : 0)
      : 0) -
    session.batteryDelta;
  const targetE = Math.min(Math.max(0, budget), caps.residential + caps.pump + caps.workshop);
  const diff = sum - targetE;

  const lamEl = overlayLayer.querySelector<HTMLElement>("[data-lam-val]");
  const balEl = overlayLayer.querySelector<HTMLElement>("[data-lam-balance]");
  const resEl = overlayLayer.querySelector<HTMLElement>("[data-lam-res]");
  const pumpEl = overlayLayer.querySelector<HTMLElement>("[data-lam-pump]");
  const workEl = overlayLayer.querySelector<HTMLElement>("[data-lam-work]");
  if (lamEl) lamEl.textContent = lam.toFixed(2);
  if (balEl) {
    balEl.textContent = `Σe = ${sum.toFixed(2)} / ${targetE.toFixed(2)} (${diff > 0 ? "+" : ""}${diff.toFixed(2)}) · U = ${utilityVal.toFixed(2)}`;
    balEl.className = sum > budget + 0.005 ? "text-danger" : Math.abs(diff) <= 0.12 ? "text-ok" : "text-warn";
  }
  if (resEl) resEl.textContent = `${res.toFixed(2)} / ${caps.residential}`;
  if (pumpEl) pumpEl.textContent = `${pump.toFixed(2)} / ${caps.pump}`;
  if (workEl) workEl.textContent = `${work.toFixed(2)} / ${caps.workshop}`;
}

root.addEventListener("input", (event: Event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;

  if (target.matches("[data-rpm-slider]")) {
    const x = Number(target.value);
    session = selectDieselPointDraft(session, x);
    const valEl = overlayLayer.querySelector<HTMLElement>("[data-rpm-val]");
    const pwrEl = overlayLayer.querySelector<HTMLElement>("[data-rpm-pwr]");
    const fuelEl = overlayLayer.querySelector<HTMLElement>("[data-rpm-fuel]");
    if (valEl) valEl.textContent = x.toFixed(2);
    if (pwrEl) pwrEl.textContent = (2 + 8 * x).toFixed(2);
    if (fuelEl) fuelEl.textContent = (0.2 + 0.8 * x).toFixed(2);
    return;
  }

  if (target.matches("[data-lambda-slider]")) {
    session = setDraftLambda(session, Number(target.value));
    updateLiveLagrangeSliderReadout();
  }
});

root.addEventListener("submit", (event: SubmitEvent) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const kind = form.dataset.stationForm;
  if (!kind) return;
  event.preventDefault();

  const fd = new FormData(form);
  if (kind === "diesel-params") {
    session = submitDieselParameters(
      session,
      String(fd.get("lower") ?? ""),
      String(fd.get("upper") ?? ""),
      String(fd.get("lipschitz") ?? ""),
      String(fd.get("epsilon") ?? ""),
    );
  } else if (kind === "diesel-sample") {
    session = submitDieselSample(session, String(fd.get("x") ?? ""), String(fd.get("value") ?? ""));
  } else if (kind === "diesel-suboptimal") {
    session = applySuboptimalDiesel(session, String(fd.get("x") ?? ""));
  } else if (kind === "lagrange-direct") {
    session = setLagrangeAllocationDirect(session, {
      residential: Number(String(fd.get("residential") ?? "0").replace(",", ".")),
      pump: Number(String(fd.get("pump") ?? "0").replace(",", ".")),
      workshop: Number(String(fd.get("workshop") ?? "0").replace(",", ".")),
    });
  } else if (kind === "lagrange-step") {
    session = submitLagrangeStep(session, fd);
  } else if (kind === "simplex-setup") {
    session = confirmSimplexSetup(session, fd);
  } else if (kind === "simplex-pivot") {
    session = submitSimplexPivot(session, fd);
  } else if (kind === "simplex-direct") {
    session = submitProductionPlan(session, fd);
  } else if (kind === "dp-setup") {
    session = confirmDpSetup(session, fd);
  } else if (kind === "dp-row") {
    session = submitDpRow(session, fd);
  }

  if (session.lastFeedback.kind === "accepted") playSuccessSound();
  else if (session.lastFeedback.kind === "incorrect-step") playSparkSound();
  syncStationFeedback();
  renderUi();
});

let backdropPointerDown = false;
root.addEventListener("pointerdown", (event: PointerEvent) => {
  ensureSoundtrack();
  backdropPointerDown = event.target instanceof Element && event.target.matches("[data-close-modal]");
});

root.addEventListener("click", (event: MouseEvent) => {
  if (!(event.target instanceof Element)) return;

  if (event.target.matches("[data-close-modal]")) {
    if (backdropPointerDown || event.target.closest("button[data-close-modal]")) {
      closeModal();
    }
    backdropPointerDown = false;
    return;
  }
  backdropPointerDown = false;

  if (event.target.closest("[data-close-villager]")) {
    world.selectedNpcId = null;
    renderUi();
    return;
  }

  const speedAttr = event.target.closest<HTMLElement>("[data-time-speed]")?.dataset.timeSpeed;
  if (speedAttr !== undefined) {
    timeSpeed = Number(speedAttr) as TimeSpeed;
    playSwitchSound(timeSpeed !== 0);
    renderUi();
    return;
  }

  if (event.target.closest("[data-toggle-tasks]")) {
    tasksExpanded = !tasksExpanded;
    renderUi();
    return;
  }

  if (event.target.closest("[data-toggle-overview]")) {
    setOverviewCamera(world, !world.camera.overview);
    renderUi();
    return;
  }

  if (event.target.closest("[data-toggle-mute]")) {
    toggleAudioMute();
    renderUi();
    return;
  }

  if (event.target.closest("[data-start-game]")) {
    ensureSoundtrack();
    screen = "playing";
    setMusicMode("calm");
    renderUi();
    return;
  }

  if (event.target.closest("[data-restart-game]")) {
    session = createGameSession();
    world = createWorldState();
    stationFeedbacks = {};
    placingUpgrade = null;
    placedUpgrade = null;
    activeModal = null;
    screen = "playing";
    timeSpeed = 1;
    craftAnimProgress = 0;
    setMusicMode("calm");
    renderUi();
    return;
  }

  const startPlacement = event.target.closest<HTMLElement>("[data-start-placement]")?.dataset.startPlacement;
  if (startPlacement) {
    const upg = startPlacement as UpgradeId;
    placingUpgrade = upg;
    activeModal = null;
    const slot = BUILD_SLOTS.find((s) => s.id === upg);
    if (slot) {
      focusCameraOnPoint(world, slot.x, slot.y);
      addFloatingCallout(world, slot.x, slot.y - 42, `📍 Кликните сюда: ${slot.shortLabel}`, "#ffe39c");
    }
    playSwitchSound(true);
    renderUi();
    return;
  }

  if (event.target.closest("[data-cancel-placement]")) {
    placingUpgrade = null;
    renderUi();
    return;
  }

  if (event.target.closest("[data-open-report]")) {
    activeModal = null;
    screen = "result";
    renderUi();
    return;
  }

  const screenTarget = event.target.closest<HTMLElement>("[data-screen]")?.dataset.screen;
  if (screenTarget === "shift") {
    screen = "playing";
    activeModal = null;
    renderUi();
    return;
  }

  const stationId = event.target.closest<HTMLElement>("[data-open-station]")?.dataset.openStation;
  if (stationId) {
    openStation(stationId as StationId);
    return;
  }

  if (event.target.closest("[data-open-preview]")) {
    openPreview();
    return;
  }

  const modeAttr = event.target.closest<HTMLElement>("[data-station-mode]")?.dataset.stationMode;
  if (modeAttr) {
    const [st, mode] = modeAttr.split(":") as [StationId, StationUiMode];
    stationModes[st] = mode;
    renderUi();
    return;
  }

  const gameAction = event.target.closest<HTMLElement>("[data-game-action]")?.dataset.gameAction;
  if (gameAction) {
    if (gameAction === "hint") {
      session = requestStationHint(session);
      syncStationFeedback();
    } else if (gameAction === "reset-station") {
      session = resetCurrentStation(session);
      if (session.activeStation === "dp") {
        placingUpgrade = null;
        placedUpgrade = null;
      }
      syncStationFeedback();
    } else if (gameAction === "preview-shift") {
      session = previewCurrentShift(session);
    } else if (gameAction === "edit-shift") {
      session = clearShiftPreview(session);
      activeModal = null;
    } else if (gameAction === "commit-shift") {
      if (session.dpSession.complete && session.recoveryAction !== null && placedUpgrade !== session.recoveryAction) {
        playSparkSound();
        renderUi();
        return;
      }
      const res = commitCurrentShift(session);
      session = res.session;
      if (res.committed) {
        stationFeedbacks = {};
        placingUpgrade = null;
        placedUpgrade = null;
        activeModal = null;
        screen = "result";
        craftAnimProgress = 0;
        playSuccessSound();
      } else {
        playSparkSound();
      }
    } else if (gameAction === "restart-mission") {
      session = createGameSession();
      world = createWorldState();
      stationFeedbacks = {};
      placingUpgrade = null;
      placedUpgrade = null;
      activeModal = null;
      screen = "playing";
      timeSpeed = 1;
      craftAnimProgress = 0;
    }
    renderUi();
    return;
  }

  if (event.target.closest("[data-tune-rpm]")) {
    const x = Number(session.draftDieselX) || 0.5;
    session = probeDieselThrottle(session, x);
    playEngineProbeSound(dieselCost(x));
    syncStationFeedback("diesel");
    renderUi();
    return;
  }

  const probeAttr = event.target.closest<HTMLElement>("[data-probe-x]")?.dataset.probeX;
  if (probeAttr) {
    const x = Number(probeAttr);
    session = probeDieselThrottle(session, x);
    playEngineProbeSound(dieselCost(x));
    syncStationFeedback("diesel");
    renderUi();
    return;
  }

  if (event.target.closest("[data-apply-suboptimal-x]")) {
    session = applySuboptimalDiesel(session, session.draftDieselX);
    playSwitchSound(true);
    syncStationFeedback("diesel");
    renderUi();
    return;
  }

  const dieselPlot = event.target.closest<SVGSVGElement>("[data-diesel-plot]");
  if (dieselPlot) {
    const rect = dieselPlot.getBoundingClientRect();
    const svgX = ((event.clientX - rect.left) / rect.width) * 640;
    const lo = Number(dieselPlot.dataset.lo ?? "0");
    const hi = Number(dieselPlot.dataset.hi ?? "1");
    const frac = Math.max(0.01, Math.min(0.99, (svgX - 36) / 568));
    const picked = lo + frac * (hi - lo);
    if (stationModes.diesel === "interactive") {
      session = probeDieselThrottle(session, picked);
      playEngineProbeSound(dieselCost(picked));
      syncStationFeedback("diesel");
    } else {
      session = selectDieselPointDraft(session, picked);
    }
    renderUi();
    return;
  }

  const batDelta = event.target.closest<HTMLElement>("[data-battery-delta]")?.dataset.batteryDelta;
  if (batDelta !== undefined) {
    session = setBatteryDelta(session, Number(batDelta));
    playSwitchSound(Number(batDelta) !== 0);
    syncStationFeedback("diesel");
    renderUi();
    return;
  }

  const swId = event.target.closest<HTMLElement>("[data-toggle-switch]")?.dataset.toggleSwitch;
  if (swId) {
    handleSwitchToggle(swId as LineSwitchId);
    syncStationFeedback("lagrange");
    renderUi();
    return;
  }

  const lamStep = event.target.closest<HTMLElement>("[data-lambda-step]")?.dataset.lambdaStep;
  if (lamStep) {
    session = setDraftLambda(session, Math.round((session.draftLambda + Number(lamStep)) * 100) / 100);
    renderUi();
    return;
  }

  if (event.target.closest("[data-apply-wheel-direct]")) {
    session = applyLagrangeWheel(session);
    if (session.lastFeedback.kind === "incorrect-step") playSparkSound();
    else playSuccessSound();
    syncStationFeedback("lagrange");
    renderUi();
    return;
  }

  const simplexCell = event.target.closest<HTMLElement>("[data-simplex-cell]")?.dataset.simplexCell;
  if (simplexCell) {
    const [r, c] = simplexCell.split(":").map(Number);
    if (Number.isInteger(r) && Number.isInteger(c)) {
      session = selectSimplexCellDraft(session, r, c);
      syncStationFeedback("simplex");
      renderUi();
    }
    return;
  }

  if (event.target.closest("[data-step-bottleneck]")) {
    session = stepWorkshopBottleneck(session);
    playSwitchSound(true);
    syncStationFeedback("simplex");
    renderUi();
    return;
  }

  const craftBatch = event.target.closest<HTMLElement>("[data-craft-batch]")?.dataset.craftBatch;
  if (craftBatch) {
    const [cStr, pStr] = craftBatch.split(":");
    session = startWorkshopCraft(session, { cable: Number(cStr), parts: Number(pStr) });
    if (session.lastFeedback.kind === "incorrect-step") playSparkSound();
    else playSuccessSound();
    syncStationFeedback("simplex");
    renderUi();
    return;
  }

  const nightOrder = event.target.closest<HTMLElement>("[data-night-order]")?.dataset.nightOrder;
  if (nightOrder) {
    const act: RecoveryAction =
      nightOrder === "repair" || nightOrder === "inverter" || nightOrder === "battery" ? nightOrder : null;
    session = chooseNightWorkOrder(session, act);
    if (placedUpgrade !== session.recoveryAction) {
      placedUpgrade = null;
    }
    if (placingUpgrade !== session.recoveryAction) {
      placingUpgrade = null;
    }
    if (session.lastFeedback.kind === "incorrect-step") playSparkSound();
    else playSuccessSound();
    syncStationFeedback("dp");
    renderUi();
    return;
  }

  const recoverySel = event.target.closest<HTMLElement>("[data-select-recovery]")?.dataset.selectRecovery;
  if (recoverySel) {
    session = selectRecoveryAction(session, recoverySel);
    if (placedUpgrade !== session.recoveryAction) {
      placedUpgrade = null;
    }
    placingUpgrade = null;
    playSuccessSound();
    syncStationFeedback("dp");
    renderUi();
  }
});

let lastTime = performance.now();
let hudTickAccum = 0;

function loop(now: number): void {
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  if (screen === "playing" && activeModal === null && timeSpeed > 0 && session.productionPlan !== null) {
    craftAnimProgress = (craftAnimProgress + dt * timeSpeed * 0.25) % 1;
  }

  const snapshot = buildWorldSnapshot(session, getCraftProgress(), placingUpgrade, placedUpgrade);
  updateLiveWorld(world, snapshot, dt, input, activeModal !== null, screen === "playing", timeSpeed);
  renderWorldCanvas(ctx, world, snapshot);

  hudTickAccum += dt;
  if (hudTickAccum >= 0.3 && activeModal === null && screen === "playing") {
    hudTickAccum = 0;
    hudLayer.innerHTML = renderDispatcherHud(session, world, snapshot, screen, timeSpeed, tasksExpanded);
  }

  requestAnimationFrame(loop);
}

renderUi();
requestAnimationFrame(loop);
