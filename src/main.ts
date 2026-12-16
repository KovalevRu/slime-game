import "./styles.css";
import { loadEnduranceCheckpoint, saveEnduranceCheckpoint } from "./app/checkpoint.ts";
import {
  playExplosionSound,
  playSparkSound,
  playSuccessSound,
  playSwitchSound,
  setMusicMode,
  startSoundtrack,
  toggleAudioMute,
} from "./audio/sfx.ts";
import {
  applySuboptimalDiesel,
  commitShiftSimulation,
  confirmDpSetup,
  confirmSimplexSetup,
  createGameSession,
  getSessionConfig,
  prepareShiftSimulation,
  repairDamagedAsset,
  resetCurrentStation,
  selectRecoveryAction,
  setActiveStation,
  skipDpToChoice,
  submitBatteryDelta,
  submitDieselParameters,
  submitDieselSample,
  submitDpRow,
  submitLagrangeDirect,
  submitLagrangeStep,
  submitProductionPlan,
  submitSimplexPivot,
  toggleLineSwitch,
  triggerDynamicSurge,
  type GameSession,
  type PreparedShiftSimulation,
  type StationId,
} from "./app/session.ts";
import { isSurgeScheduled } from "./domain/events.ts";
import { getMissionStatus } from "./domain/model.ts";
import type { LineSwitchId, RepairableAssetKey, SimulationTimelineEvent, UpgradeId } from "./domain/types.ts";
import type { LearningFeedback } from "./learning/index.ts";
import {
  renderDispatcherHud,
  renderDispatcherOverlay,
  type DispatcherScreen,
  type TimeSpeed,
} from "./ui/liveHud.ts";
import {
  DEFAULT_PRES_DEMO,
  TOTAL_PRESENTATION_SLIDES,
  renderPresentationDemoResult,
  type PresentationDemoState,
} from "./ui/presentation.ts";
import type { ModalMode } from "./ui/stations.ts";
import { renderMenu3dScene } from "./world/menuScene3d.ts";
import { renderWorldCanvas } from "./world/renderer.ts";
import {
  addFloatingCallout,
  createWorldState,
  focusCameraOnPoint,
  panCameraBy,
  screenToWorld,
  setOverviewCamera,
  triggerAccidentBurst,
  updateLiveWorld,
  zoomCameraAt,
} from "./world/simulation.ts";
import { VIEW_HEIGHT, VIEW_WIDTH, type InputState, type WorldSnapshot } from "./world/types.ts";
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

interface ShiftPlaybackState {
  prepared: PreparedShiftSimulation;
  elapsed: number;
  duration: number;
  finishWait: number;
  firedIndices: Set<number>;
  dieselDamaged: boolean;
  batteryDamaged: boolean;
  pumpDamaged: boolean;
  workshopDamaged: boolean;
  residentialDamaged: boolean;
  substationDamaged: boolean;
  branchShorted: boolean;
}

let checkpoint: GameSession | null = null;
try {
  checkpoint = loadEnduranceCheckpoint(window.localStorage);
} catch {
  // Some browser privacy settings block access to localStorage itself.
}
let session: GameSession = checkpoint ?? createGameSession();
let world = createWorldState();
let screen: DispatcherScreen = "start";
let activeModal: ModalMode = null;
let tutorialOpen = false;
let tutorialStep = 0;
let presentationOpen = false;
let presentationSlide = 0;
let presentationDemo: PresentationDemoState = { ...DEFAULT_PRES_DEMO };
let timeSpeed: TimeSpeed = 1;
let craftAnimProgress = 0;
let placingUpgrade: UpgradeId | null = null;
let placedUpgrade: UpgradeId | null = null;
let activePlayback: ShiftPlaybackState | null = null;
let hudPointerActive = false;
let lastPointerUpMs = 0;
let lastHudHtml = "";
let lastOverlayHtml = "";
const menuPointerOffset = { x: 0, y: 0 };

let stationFeedbacks: Partial<Record<StationId, LearningFeedback>> = {};

const input: InputState = { keys: new Set<string>() };

function getCraftProgress(): number | null {
  return session.productionPlan !== null ? craftAnimProgress : null;
}

function syncStationFeedback(station: StationId = session.activeStation): void {
  stationFeedbacks[station] = session.lastFeedback;
}

function getCurrentSnapshot(): WorldSnapshot {
  if (screen === "simulating" && activePlayback) {
    const pb = activePlayback;
    const progress = Math.min(1, pb.elapsed / pb.duration);
    const next = pb.prepared.result.nextState ?? session.state;
    const lerp = (a: number, b: number) => a + (b - a) * progress;
    const dec = pb.prepared.decisions;
    return {
      state: {
        ...session.state,
        fuel: lerp(session.state.fuel, next.fuel),
        water: lerp(session.state.water, next.water),
        batteryCharge: lerp(session.state.batteryCharge, next.batteryCharge),
        comfort: Math.round(lerp(session.state.comfort, next.comfort)),
        assets: {
          ...session.state.assets,
          dieselDamaged: pb.dieselDamaged,
          batteryDamaged: pb.batteryDamaged,
          pumpDamaged: pb.pumpDamaged,
          workshopDamaged: pb.workshopDamaged,
          residentialDamaged: pb.residentialDamaged,
          substationDamaged: pb.substationDamaged,
          switches: {
            ...dec.switches,
            branch: pb.branchShorted ? false : dec.switches.branch,
          },
        },
      },
      switches: {
        ...dec.switches,
        branch: pb.branchShorted ? false : dec.switches.branch,
      },
      dieselLoad: dec.dieselLoad,
      solarEnergy: pb.prepared.result.solarEnergy,
      batteryMode:
        dec.batteryDelta > 0.01 ? "charge" : dec.batteryDelta < -0.01 ? "discharge" : "reserve",
      pressureLambda: 1,
      allocation: dec.energy,
      overloaded:
        dec.energy.residential + dec.energy.pump + dec.energy.workshop >
        pb.prepared.result.energyBudget + 0.01,
      craftProgress: dec.production.cable + dec.production.parts > 0 ? progress : null,
      placingUpgrade: null,
      placedUpgrade,
    };
  }
  return buildWorldSnapshot(session, getCraftProgress(), placingUpgrade, placedUpgrade);
}

function getSimProgress(): number {
  if (!activePlayback) return 0;
  return Math.min(1, activePlayback.elapsed / activePlayback.duration);
}

function applyHudHtml(html: string): void {
  if (html === lastHudHtml) return;
  lastHudHtml = html;
  hudLayer.innerHTML = html;
}

function applyOverlayHtml(html: string): void {
  if (html === lastOverlayHtml) return;
  lastOverlayHtml = html;
  overlayLayer.innerHTML = html;
}

function renderUi(): void {
  const snapshot = getCurrentSnapshot();
  hudTickAccum = 0;
  applyHudHtml(
    renderDispatcherHud(
      session,
      world,
      snapshot,
      screen,
      timeSpeed,
      getSimProgress(),
    ),
  );
  applyOverlayHtml(
    renderDispatcherOverlay(
      session,
      world,
      screen,
      activeModal,
      stationFeedbacks,
      placedUpgrade,
      tutorialOpen,
      tutorialStep,
      presentationOpen,
      presentationSlide,
      Boolean(document.fullscreenElement),
      presentationDemo,
      checkpoint?.state.completedShifts ?? null,
    ),
  );
}

function firePlaybackEvent(ev: SimulationTimelineEvent, pb: ShiftPlaybackState): void {
  const zone = BUILDING_ZONES.find((z) => z.id === ev.zoneId);
  const pole = ev.zoneId === "blocks" ? SWITCH_POLES.find((p) => p.id === "branch") : null;
  const x = zone?.x ?? pole?.x ?? 800;
  const y = zone?.y ?? pole?.y ?? 550;

  if (ev.severity === "fatal") {
    playExplosionSound();
    triggerAccidentBurst(world, x, y, "explosion");
    world.faultZones[ev.zoneId] = "fire";
    addFloatingCallout(world, x, y - 48, ev.title, "#ff9985");
  } else if (ev.severity === "accident") {
    if (ev.title.includes("КЗ") || ev.title.includes("Пробой")) {
      playSparkSound();
      triggerAccidentBurst(world, pole?.x ?? x, pole?.y ?? y, "short");
      world.faultZones[ev.zoneId] = "short";
    } else {
      playExplosionSound();
      triggerAccidentBurst(world, x, y, "fire");
      world.faultZones[ev.zoneId] = ev.zoneId === "pump" || ev.zoneId === "workshop" ? "broken" : "fire";
    }
    addFloatingCallout(world, x, y - 42, ev.title, "#ffbe80");
  } else if (ev.severity === "warn") {
    playSparkSound();
    world.faultZones[ev.zoneId] = "overheat";
    addFloatingCallout(world, x, y - 36, ev.title, "#f5cf87");
  } else {
    playSuccessSound();
    addFloatingCallout(world, x, y - 36, ev.title, "#d5ebc4");
  }

  if (ev.title.includes("трансформатор") || ev.title.includes("Перегрузка линии")) {
    world.faultZones.substation = "fire";
    const subZone = BUILDING_ZONES.find((z) => z.id === "substation");
    if (subZone) {
      triggerAccidentBurst(world, subZone.x, subZone.y, "fire");
    }
  }
  if (ev.zoneId === "diesel" && (ev.severity === "fatal" || ev.title.includes("взрыв"))) {
    pb.dieselDamaged = true;
  }
  if (ev.zoneId === "battery" && ev.severity === "accident") {
    pb.batteryDamaged = true;
  }
  if (ev.zoneId === "pump" && ev.title.includes("Перегрузка")) {
    pb.pumpDamaged = true;
  }
  if (ev.zoneId === "residential" && ev.title.includes("Перегрузка")) {
    pb.residentialDamaged = true;
  }
  if (ev.zoneId === "substation" && ev.title.includes("БЛЭКАУТ")) {
    pb.substationDamaged = true;
  }
  if (ev.zoneId === "workshop" && ev.severity !== "info") {
    pb.workshopDamaged = true;
  }
  if (ev.zoneId === "blocks" && ev.title.includes("КЗ")) {
    pb.branchShorted = true;
  }
  if (ev.title.includes("БЛЭКАУТ") || ev.title.includes("ОБЕСТОЧИВАНИЕ")) {
    world.blackout = true;
  }

  if (ev.residentId) {
    const victim = world.npcs.find((n) => n.id === ev.residentId);
    if (victim && victim.alive) {
      victim.alive = false;
      victim.causeOfDeath = ev.detail;
      triggerAccidentBurst(world, victim.x, victim.y, "explosion");
      const witness = world.npcs.find((n) => n.alive && n.id !== victim.id);
      if (witness) {
        witness.bubbleText = `${victim.name} погиб(ла)!!`;
        witness.bubbleTimer = 3.5;
      }
    }
  }
}

function startShiftPlayback(): void {
  const config = getSessionConfig(session);
  if (screen !== "playing" || getMissionStatus(session.state, config).kind !== "ongoing") return;
  if (isSurgeScheduled(config) && !session.waveState.surgeChecked && triggerWorldSurge()) {
    renderUi();
    return;
  }
  const prepared = prepareShiftSimulation(session);
  activeModal = null;
  placingUpgrade = null;
  world.faultZones = {};
  world.blackout = false;
  if (timeSpeed === 0) timeSpeed = 1;
  activePlayback = {
    prepared,
    elapsed: 0,
    duration: 5.5,
    finishWait: 0,
    firedIndices: new Set<number>(),
    dieselDamaged: session.state.assets.dieselDamaged,
    batteryDamaged: session.state.assets.batteryDamaged,
    pumpDamaged: session.state.assets.pumpDamaged,
    workshopDamaged: session.state.assets.workshopDamaged,
    residentialDamaged: session.state.assets.residentialDamaged,
    substationDamaged: session.state.assets.substationDamaged,
    branchShorted: false,
  };
  screen = "simulating";
  setOverviewCamera(world, true);
  renderUi();
}

function finishShiftPlayback(): void {
  if (!activePlayback) return;
  const pb = activePlayback;
  pb.prepared.result.timeline.forEach((ev, idx) => {
    if (!pb.firedIndices.has(idx)) {
      pb.firedIndices.add(idx);
      firePlaybackEvent(ev, pb);
    }
  });
  for (const cas of pb.prepared.result.casualtiesInShift) {
    const npc = world.npcs.find((n) => n.id === cas.id);
    if (npc && npc.alive) {
      npc.alive = false;
      npc.causeOfDeath = cas.cause;
    }
  }
  session = commitShiftSimulation(session, pb.prepared);
  storeCheckpoint();
  activePlayback = null;
  stationFeedbacks = {};
  placingUpgrade = null;
  placedUpgrade = null;
  activeModal = null;
  craftAnimProgress = 0;
  screen = "result";
  renderUi();
}

function storeCheckpoint(): void {
  checkpoint = getMissionStatus(session.state, getSessionConfig(session)).kind === "ongoing" ? session : null;
  try {
    saveEnduranceCheckpoint(window.localStorage, checkpoint);
  } catch {
    // Preserve the in-memory checkpoint if browser storage is blocked.
  }
}

function openStation(station: StationId): void {
  if (screen === "simulating") return;
  session = setActiveStation(session, station);
  activeModal = station;
  input.keys.clear();
  renderUi();
}

function closeModal(): void {
  if (activeModal === null && !tutorialOpen && !presentationOpen) return;
  activeModal = null;
  tutorialOpen = false;
  presentationOpen = false;
  renderUi();
}

function handleSwitchToggle(id: LineSwitchId): void {
  session = toggleLineSwitch(session, id);
  if (id === "branch" && session.state.assets.branchDamaged && session.switches.branch) {
    playSparkSound();
    addFloatingCallout(world, 1175, 215, "⚠ Б1–Б2: рубильник замкнут на обрыв", "#ffcabf");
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

  if (presentationOpen) {
    if (event.key === "ArrowRight" || event.key === " ") {
      event.preventDefault();
      presentationSlide = Math.min(TOTAL_PRESENTATION_SLIDES - 1, presentationSlide + 1);
      playSwitchSound(true);
      renderUi();
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      presentationSlide = Math.max(0, presentationSlide - 1);
      playSwitchSound(true);
      renderUi();
      return;
    }
    if (event.key.toLowerCase() === "f" || event.key.toLowerCase() === "а") {
      event.preventDefault();
      if (document.fullscreenElement) {
        void document.exitFullscreen?.();
      } else {
        void document.documentElement.requestFullscreen?.();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      presentationOpen = false;
      renderUi();
      return;
    }
  }

  if (event.key === "Escape" && (activeModal !== null || tutorialOpen)) {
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
  } else if (kind === "battery-delta") {
    session = submitBatteryDelta(session, String(fd.get("deltaB") ?? ""));
  } else if (kind === "lagrange-direct") {
    session = submitLagrangeDirect(session, fd);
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

  playSwitchSound(true);
  syncStationFeedback();
  renderUi();
});

let backdropPointerDown = false;
root.addEventListener("pointerdown", (event: PointerEvent) => {
  ensureSoundtrack();
  if (
    event.target instanceof Element &&
    (hudLayer.contains(event.target) || overlayLayer.contains(event.target))
  ) {
    hudPointerActive = true;
    hudTickAccum = 0;
  }
  backdropPointerDown = event.target instanceof Element && event.target.matches("[data-close-modal]");
});
window.addEventListener("pointerup", () => {
  if (hudPointerActive) lastPointerUpMs = performance.now();
  hudPointerActive = false;
});
window.addEventListener("pointercancel", () => {
  if (hudPointerActive) lastPointerUpMs = performance.now();
  hudPointerActive = false;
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

  if (event.target.closest("[data-open-presentation]")) {
    ensureSoundtrack();
    presentationOpen = true;
    presentationSlide = 0;
    presentationDemo = { ...DEFAULT_PRES_DEMO };
    playSwitchSound(true);
    renderUi();
    return;
  }

  const demoPreset = event.target.closest<HTMLElement>("[data-pres-preset]")?.dataset.presPreset;
  if (demoPreset) {
    if (demoPreset === "optimal") {
      presentationDemo = { ...DEFAULT_PRES_DEMO };
    } else if (demoPreset === "line-burn") {
      presentationDemo = {
        dieselX: 0.48,
        batteryDelta: 0,
        branchSwitchOn: false,
        resPower: 1.8,
        pumpPower: 4.8,
        workPower: 0.4,
      };
    } else if (demoPreset === "blackout") {
      presentationDemo = {
        dieselX: 0.48,
        batteryDelta: 0,
        branchSwitchOn: false,
        resPower: 4.5,
        pumpPower: 3.8,
        workPower: 2.5,
      };
    } else if (demoPreset === "short-circuit") {
      presentationDemo = {
        dieselX: 0.48,
        batteryDelta: 0,
        branchSwitchOn: true,
        resPower: 3.1,
        pumpPower: 2.3,
        workPower: 1.7,
      };
    }
    playSwitchSound(true);
    renderUi();
    return;
  }

  if (event.target.closest("[data-pres-prev]")) {
    presentationSlide = Math.max(0, presentationSlide - 1);
    playSwitchSound(true);
    renderUi();
    return;
  }

  if (event.target.closest("[data-pres-next]")) {
    presentationSlide = Math.min(TOTAL_PRESENTATION_SLIDES - 1, presentationSlide + 1);
    playSwitchSound(true);
    renderUi();
    return;
  }

  const presDot = event.target.closest<HTMLElement>("[data-pres-dot]")?.dataset.presDot;
  if (presDot !== undefined) {
    presentationSlide = Math.max(0, Math.min(TOTAL_PRESENTATION_SLIDES - 1, Number(presDot) || 0));
    playSwitchSound(true);
    renderUi();
    return;
  }

  if (event.target.closest("[data-pres-fullscreen]")) {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void document.documentElement.requestFullscreen?.();
    }
    return;
  }

  if (event.target.closest("[data-pres-close]")) {
    presentationOpen = false;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    }
    playSwitchSound(false);
    renderUi();
    return;
  }

  if (event.target.closest("[data-pres-play]")) {
    ensureSoundtrack();
    presentationOpen = false;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    }
    screen = "playing";
    setMusicMode("calm");
    renderUi();
    return;
  }

  if (event.target.closest("[data-open-tutorial]")) {
    ensureSoundtrack();
    tutorialOpen = true;
    tutorialStep = 0;
    playSwitchSound(true);
    renderUi();
    return;
  }

  const tutStepAttr = event.target.closest<HTMLElement>("[data-tutorial-step]")?.dataset.tutorialStep;
  if (tutStepAttr !== undefined) {
    tutorialStep = Number(tutStepAttr) || 0;
    playSwitchSound(true);
    renderUi();
    return;
  }

  if (event.target.closest("[data-tutorial-prev]")) {
    tutorialStep = Math.max(0, tutorialStep - 1);
    playSwitchSound(true);
    renderUi();
    return;
  }

  if (event.target.closest("[data-tutorial-next]")) {
    tutorialStep = Math.min(4, tutorialStep + 1);
    playSwitchSound(true);
    renderUi();
    return;
  }

  if (event.target.closest("[data-tutorial-close]")) {
    tutorialOpen = false;
    playSwitchSound(false);
    renderUi();
    return;
  }

  if (event.target.closest("[data-tutorial-start]")) {
    ensureSoundtrack();
    tutorialOpen = false;
    screen = "playing";
    setMusicMode("calm");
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

  const resetRunTo = (targetScreen: DispatcherScreen, nextSession: GameSession): void => {
    activePlayback = null;
    session = nextSession;
    world = createWorldState();
    stationFeedbacks = {};
    placingUpgrade = null;
    placedUpgrade = null;
    activeModal = null;
    tutorialOpen = false;
    presentationOpen = false;
    screen = targetScreen;
    timeSpeed = 1;
    craftAnimProgress = 0;
    setMusicMode(targetScreen === "start" ? "none" : "calm");
    renderUi();
  };

  if (event.target.closest("[data-resume-game]") && checkpoint) {
    ensureSoundtrack();
    resetRunTo("playing", checkpoint);
    return;
  }

  if (event.target.closest("[data-start-game]")) {
    ensureSoundtrack();
    resetRunTo("playing", createGameSession());
    storeCheckpoint();
    return;
  }

  if (event.target.closest("[data-back-to-menu]")) {
    resetRunTo("start", checkpoint ?? session);
    return;
  }

  if (event.target.closest("[data-restart-game]")) {
    resetRunTo("playing", createGameSession());
    storeCheckpoint();
    return;
  }

  if (event.target.closest("[data-trigger-surge]")) {
    triggerWorldSurge();
    renderUi();
    return;
  }

  if (event.target.closest("[data-launch-shift]")) {
    startShiftPlayback();
    return;
  }

  if (event.target.closest("[data-skip-simulation]")) {
    finishShiftPlayback();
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
    world.faultZones = {};
    world.blackout = false;
    world.shiftClock = 0;
    setOverviewCamera(world, false);
    renderUi();
    return;
  }

  const stationId = event.target.closest<HTMLElement>("[data-open-station]")?.dataset.openStation;
  if (stationId) {
    openStation(stationId as StationId);
    return;
  }

  const gameAction = event.target.closest<HTMLElement>("[data-game-action]")?.dataset.gameAction;
  if (gameAction) {
    if (gameAction === "reset-station") {
      session = resetCurrentStation(session);
      if (session.activeStation === "dp") {
        placingUpgrade = null;
        placedUpgrade = null;
      }
      syncStationFeedback();
    } else if (gameAction === "skip-dp") {
      session = skipDpToChoice(session);
      syncStationFeedback("dp");
    } else if (gameAction === "restart-mission") {
      resetRunTo("playing", createGameSession());
      storeCheckpoint();
      return;
    }
    renderUi();
    return;
  }

  const repairAsset = event.target.closest<HTMLElement>("[data-repair-asset]")?.dataset.repairAsset;
  if (repairAsset) {
    session = repairDamagedAsset(session, repairAsset as RepairableAssetKey);
    playSwitchSound(true);
    syncStationFeedback();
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

  const recoverySel = event.target.closest<HTMLElement>("[data-select-recovery]")?.dataset.selectRecovery;
  if (recoverySel) {
    session = selectRecoveryAction(session, recoverySel);
    if (placedUpgrade !== session.recoveryAction) {
      placedUpgrade = null;
    }
    placingUpgrade = null;
    playSwitchSound(true);
    syncStationFeedback("dp");
    renderUi();
  }
});

root.addEventListener("input", (event: Event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  const key = target.dataset.presDemoInput as keyof PresentationDemoState | undefined;
  if (!key || key === "branchSwitchOn") return;

  presentationDemo = { ...presentationDemo, [key]: Number(target.value) };
  const labelIdMap: Record<Exclude<keyof PresentationDemoState, "branchSwitchOn">, string> = {
    dieselX: "demo-val-x",
    batteryDelta: "demo-val-b",
    resPower: "demo-val-res",
    pumpPower: "demo-val-pump",
    workPower: "demo-val-work",
  };
  const labelEl = document.getElementById(labelIdMap[key]);
  if (labelEl) labelEl.textContent = Number(target.value).toFixed(2).replace(".", ",");
  const liveBox = document.getElementById("pres-demo-live");
  if (liveBox) liveBox.innerHTML = renderPresentationDemoResult(presentationDemo);
});

root.addEventListener("change", (event: Event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (!target.matches("[data-pres-demo-branch]")) return;
  presentationDemo = { ...presentationDemo, branchSwitchOn: target.checked };
  const span = target.parentElement?.querySelector("span");
  if (span) {
    span.textContent = `Рубильник оборванной линии Б1–Б2 (${target.checked ? "ВКЛ ⚠" : "ВЫКЛ"})`;
  }
  const liveBox = document.getElementById("pres-demo-live");
  if (liveBox) liveBox.innerHTML = renderPresentationDemoResult(presentationDemo);
});

let lastTime = performance.now();
let hudTickAccum = 0;

function triggerWorldSurge(): boolean {
  const res = triggerDynamicSurge(session);
  session = res.session;
  const surge = res.session.waveState.surgeEvent;
  if (!res.triggered || !surge) return false;
  session = res.session;
  const zone = BUILDING_ZONES.find((z) => z.id === surge.zoneId);
  const zx = zone?.x ?? 645;
  const zy = zone?.y ?? 575;
  playSparkSound();
  world.lightningAlpha = 0.28;
  triggerAccidentBurst(world, zx, zy, "short");
  addFloatingCallout(world, zx, zy - 46, `⚡ ${surge.title}`, "#ffcf73");
  return true;
}

window.addEventListener("pointermove", (event: PointerEvent) => {
  if (screen !== "start") return;
  const nx = (event.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
  const ny = (event.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
  menuPointerOffset.x = nx;
  menuPointerOffset.y = ny;
});

function loop(now: number): void {
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  if (
    screen === "playing" &&
    activeModal === null &&
    timeSpeed > 0 &&
    !session.waveState.surgeChecked &&
    isSurgeScheduled(getSessionConfig(session)) &&
    world.shiftClock >= 8
  ) {
    triggerWorldSurge();
    renderUi();
  }

  if (screen === "simulating" && activePlayback && timeSpeed > 0) {
    const pb = activePlayback;
    pb.elapsed += dt * timeSpeed;
    const progress = Math.min(1, pb.elapsed / pb.duration);
    pb.prepared.result.timeline.forEach((ev, idx) => {
      if (progress >= ev.progress && !pb.firedIndices.has(idx)) {
        pb.firedIndices.add(idx);
        firePlaybackEvent(ev, pb);
      }
    });
    if (progress >= 1) {
      pb.finishWait += dt * timeSpeed;
      if (pb.finishWait >= 0.85) {
        finishShiftPlayback();
      }
    }
  }

  if (screen === "playing" && activeModal === null && timeSpeed > 0 && session.productionPlan !== null) {
    craftAnimProgress = (craftAnimProgress + dt * timeSpeed * 0.25) % 1;
  }

  const snapshot = getCurrentSnapshot();
  const isSimActive = screen === "playing" || screen === "simulating";
  const modalOpen = activeModal !== null || tutorialOpen || presentationOpen;
  updateLiveWorld(world, snapshot, dt, input, modalOpen, isSimActive, timeSpeed);
  if (screen === "start" && !presentationOpen) {
    renderMenu3dScene(ctx, now / 1000, menuPointerOffset);
  } else if (screen !== "start") {
    renderWorldCanvas(ctx, world, snapshot);
  }

  hudTickAccum += dt;
  const hudInterval = screen === "simulating" ? 0.15 : 0.45;
  const pointerSettled = !hudPointerActive && now - lastPointerUpMs > 150;
  if (hudTickAccum >= hudInterval && !modalOpen && isSimActive && pointerSettled) {
    hudTickAccum = 0;
    applyHudHtml(
      renderDispatcherHud(
        session,
        world,
        snapshot,
        screen,
        timeSpeed,
        getSimProgress(),
      ),
    );
  }

  requestAnimationFrame(loop);
}

renderUi();
requestAnimationFrame(loop);
