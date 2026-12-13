import "./styles.css";
import {
  playEngineProbeSound,
  playSuccessSound,
  playSwitchSound,
  setMusicIntense,
  setMusicMode,
  startSoundtrack,
  toggleAudioMute,
} from "./audio/sfx.ts";
import type { LineSwitchId, RecoveryAction } from "./domain/types.ts";
import { solveGridDpToEnd } from "./algorithms/index.ts";
import {
  canAffordUpgrade,
  createLiveGame,
  finishShiftAndApplyUpgrade,
  getLiveAllocation,
  probeLiveDiesel,
  startLiveCraft,
  toggleLiveSwitch,
  type BatteryMode,
  type CraftFocus,
  type LiveGame,
} from "./game/engine.ts";
import { getFuneralStage, renderLiveHud, renderLiveOverlay, type LiveModal } from "./ui/liveHud.ts";
import { renderWorldCanvas } from "./world/renderer.ts";
import {
  addFloatingCallout,
  createWorldState,
  performSwordSlash,
  triggerExplosionAt,
  updateLiveWorld,
} from "./world/simulation.ts";
import { VIEW_HEIGHT, VIEW_WIDTH, type InputState } from "./world/types.ts";
import { BUILDING_ZONES, SWITCH_POLES } from "./world/villageLayout.ts";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("Не найден корневой элемент #app.");

root.innerHTML = `
  <div class="game-viewport">
    <canvas id="village-canvas" width="${VIEW_WIDTH}" height="${VIEW_HEIGHT}" aria-label="Последняя линия 2D"></canvas>
    <div id="hud-layer"></div>
    <div id="overlay-layer"></div>
  </div>
`;

const viewportEl = document.querySelector<HTMLElement>(".game-viewport")!;
const canvas = document.querySelector<HTMLCanvasElement>("#village-canvas")!;
const ctx = canvas.getContext("2d")!;
const hudLayer = document.querySelector<HTMLElement>("#hud-layer")!;
const overlayLayer = document.querySelector<HTMLElement>("#overlay-layer")!;

let game: LiveGame = createLiveGame();
let world = createWorldState();
let activeModal: LiveModal = null;
const input: InputState = { keys: new Set<string>() };

function renderUi(): void {
  viewportEl.classList.toggle("is-bw-fading", game.phase === "funeral_fade");
  viewportEl.classList.toggle("is-bw-cutscene", game.phase === "funeral");
  hudLayer.innerHTML = renderLiveHud(game, world);
  overlayLayer.innerHTML = renderLiveOverlay(game, activeModal, world);
}

function openModal(kind: LiveModal): void {
  activeModal = kind;
  input.keys.clear();
  renderUi();
}

function closeModal(): void {
  if (activeModal === null) return;
  activeModal = null;
  renderUi();
}

function handleSwitchToggle(id: LineSwitchId): void {
  if (id === "branch" && game.state.assets.branchDamaged) {
    // Can physically repair right at the pole if holding cable or enough crafted in stock!
    if (world.player.carrying === "cable" || (game.liveCable >= 1 && game.liveParts >= 0.5)) {
      if (world.player.carrying === "cable") {
        world.player.carrying = "none";
      }
      game.liveCable = Math.max(0, game.liveCable - 1);
      game.liveParts = Math.max(0, game.liveParts - 0.5);
      game.state.assets.branchDamaged = false;
      game.switches.branch = true;
      game.state.resilienceScore += 4;
      playSuccessSound();
      triggerExplosionAt(world, 1175, 255, "spark", "🔧 ЛИНИЯ ПОЧИНЕНА И ВКЛЮЧЕНА!");
      addFloatingCallout(world, 1365, 200, "💡 В домах Б1–Б2 зажёгся свет!", "#d6ecc8");
      for (const npc of world.npcs) {
        if (npc.role === "resident") {
          npc.bubbleText = "Ура, свет вернулся!";
          npc.bubbleTimer = 4;
        }
      }
      renderUi();
      return;
    }
    triggerExplosionAt(world, 1175, 255, "spark", "⚡ ОБРЫВ! Нужен кабель (1) и запч. (0,5)");
    renderUi();
    return;
  }

  const res = toggleLiveSwitch(game, id);
  if (res.ok) {
    playSwitchSound(game.switches[id]);
  }
  renderUi();
}

function feedCanteen(): void {
  world.canteenFedShift = true;
  world.player.hp = Math.min(world.player.maxHp, world.player.hp + 35);
  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    npc.hunger = 100;
    npc.hp = Math.min(npc.maxHp, npc.hp + 30);
    npc.bubbleText = "Вкусный горячий ужин!";
    npc.bubbleTimer = 3.2;
  }
  playSuccessSound();
  addFloatingCallout(world, 665, 205, "+ Сытость 100%, +35 HP и счастье!", "#d6ecc8");
  renderUi();
}

let soundtrackBooted = false;
function ensureSoundtrack(): void {
  if (!soundtrackBooted) {
    soundtrackBooted = true;
    startSoundtrack();
    if (game.phase === "start") {
      setMusicMode("none");
    }
  }
}

function extinguishHazard(): void {
  const h = world.hazard;
  if (!h) return;
  addFloatingCallout(world, h.x, h.y - 24, "✓ Авария потушена!", "#d6ecc8");
  world.hazard = null;
  playSuccessSound();
  for (let i = 0; i < 16; i += 1) {
    world.particles.push({
      x: h.x + (Math.random() - 0.5) * 24,
      y: h.y,
      vx: (Math.random() - 0.5) * 35,
      vy: -25 - Math.random() * 20,
      life: 0,
      maxLife: 0.7,
      size: 5,
      color: "rgba(235, 232, 224, 0.55)",
      kind: "steam",
    });
  }
  renderUi();
}

function interactNearest(): void {
  if (game.phase !== "playing" || activeModal !== null) return;
  const t = world.nearestTarget;
  if (!t) return;

  if (t.kind === "hazard") {
    extinguishHazard();
    return;
  }
  if (t.kind === "switch") {
    handleSwitchToggle(t.pole.id);
    return;
  }
  if (t.kind === "npc") {
    world.selectedNpcId = t.npc.id;
    t.npc.bubbleText = t.npc.rumor;
    t.npc.bubbleTimer = 4.5;
    renderUi();
    return;
  }

  // Building interaction
  const id = t.zone.id;
  if (id === "canteen") {
    feedCanteen();
  } else if (id === "diesel" || id === "solar" || id === "battery") {
    openModal("diesel");
  } else if (id === "substation" || id === "residential" || id === "pump" || id === "blocks") {
    openModal("substation");
  } else if (id === "workshop") {
    openModal("workshop");
  } else if (id === "depot") {
    if (
      world.player.carrying === "none" &&
      game.state.assets.branchDamaged &&
      game.liveCable >= 1 &&
      game.liveParts >= 0.5
    ) {
      world.player.carrying = "cable";
      playSuccessSound();
      addFloatingCallout(world, t.zone.x, t.zone.y - 38, "Взят кабель! Неси к опоре Б1–Б2!", "#fae0aa");
      renderUi();
    } else {
      openModal("depot");
    }
  }
}

canvas.addEventListener("click", (event: MouseEvent) => {
  ensureSoundtrack();
  if (game.phase !== "playing" || activeModal !== null || world.player.hp <= 0) return;
  const rect = canvas.getBoundingClientRect();
  const wx = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH + world.camera.x;
  const wy = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT + world.camera.y;

  if (world.player.hasSword && world.bugs.length > 0) {
    for (const bug of world.bugs) {
      if (Math.hypot(wx - bug.x, wy - bug.y) <= 44) {
        world.player.facing = Math.atan2(bug.y - world.player.y, bug.x - world.player.x);
        if (Math.hypot(bug.x - world.player.x, bug.y - world.player.y) <= 116) {
          performSwordSlash(world);
        } else {
          world.player.target = { x: bug.x, y: bug.y };
        }
        renderUi();
        return;
      }
    }
  }

  if (world.hazard && Math.hypot(wx - world.hazard.x, wy - world.hazard.y) <= 48) {
    if (Math.hypot(world.player.x - world.hazard.x, world.player.y - world.hazard.y) <= 125) {
      extinguishHazard();
    } else {
      world.player.target = { x: world.hazard.x, y: world.hazard.y };
    }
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
    if (Math.hypot(wx - pole.x, wy - pole.y) <= 28) {
      if (Math.hypot(world.player.x - pole.x, world.player.y - pole.y) <= pole.interactRadius + 45) {
        handleSwitchToggle(pole.id);
      } else {
        world.player.target = { x: pole.x, y: pole.y };
      }
      return;
    }
  }

  for (const zone of BUILDING_ZONES) {
    if (
      wx >= zone.x - zone.w / 2 &&
      wx <= zone.x + zone.w / 2 &&
      wy >= zone.y - zone.h / 2 &&
      wy <= zone.y + zone.h / 2
    ) {
      if (zone.id === "canteen") feedCanteen();
      else if (zone.id === "diesel" || zone.id === "solar" || zone.id === "battery") openModal("diesel");
      else if (zone.id === "workshop") openModal("workshop");
      else if (zone.id === "depot" || zone.id === "blocks") openModal("depot");
      else openModal("substation");
      return;
    }
  }

  world.selectedNpcId = null;
  world.player.target = { x: wx, y: wy };
  renderUi();
});

window.addEventListener("keydown", (event: KeyboardEvent) => {
  ensureSoundtrack();
  const activeTag = document.activeElement?.tagName;
  if (activeTag === "INPUT" || activeTag === "SELECT") return;

  if (event.key === "Escape" && activeModal !== null) {
    event.preventDefault();
    closeModal();
    return;
  }

  if (
    (event.code === "Space" || event.code === "KeyF") &&
    game.phase === "playing" &&
    activeModal === null &&
    world.player.hp > 0
  ) {
    event.preventDefault();
    world.player.target = null;
    performSwordSlash(world);
    renderUi();
    return;
  }

  if (
    (event.code === "KeyE" || event.key === "e" || event.key === "е" || event.key === "у") &&
    game.phase === "playing" &&
    activeModal === null &&
    world.player.hp > 0
  ) {
    event.preventDefault();
    interactNearest();
    return;
  }

  input.keys.add(event.code);
});

window.addEventListener("keyup", (event: KeyboardEvent) => {
  input.keys.delete(event.code);
});

window.addEventListener("blur", () => {
  input.keys.clear();
});

root.addEventListener("input", (event: Event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;

  if (target.matches("[data-live-rpm]")) {
    const x = Number(target.value);
    const { wear } = probeLiveDiesel(game, x);
    playEngineProbeSound(wear);
    renderUi();
    root.querySelector<HTMLInputElement>("[data-live-rpm]")?.focus();
    return;
  }

  if (target.matches("[data-live-lam]")) {
    game.pressureLambda = Math.max(0.45, Math.min(2.8, Number(target.value)));
    game.manualBypass = null;
    renderUi();
    root.querySelector<HTMLInputElement>("[data-live-lam]")?.focus();
  }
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

  if (event.target.closest("[data-toggle-mute]")) {
    toggleAudioMute();
    renderUi();
    return;
  }

  if (event.target.closest("[data-start-game]")) {
    ensureSoundtrack();
    game.phase = "playing";
    setMusicMode("calm");
    renderUi();
    return;
  }

  if (event.target.closest("[data-next-cutscene]")) {
    ensureSoundtrack();
    game.phase = "next_chapter";
    setMusicMode("calm");
    renderUi();
    return;
  }

  if (event.target.closest("[data-start-fresh-shift]")) {
    ensureSoundtrack();
    game = createLiveGame();
    world = createWorldState();
    game.phase = "playing";
    activeModal = null;
    setMusicMode("calm");
    renderUi();
    return;
  }

  if (event.target.closest("[data-go-funeral]")) {
    ensureSoundtrack();
    game.phase = "funeral";
    setMusicMode("funeral");
    renderUi();
    return;
  }

  if (event.target.closest("[data-skip-funeral]")) {
    world.funeralTimer = 30.5;
    lastFuneralStage = 4;
    renderUi();
    return;
  }

  if (event.target.closest("[data-restart-game]")) {
    game = createLiveGame();
    world = createWorldState();
    activeModal = null;
    setMusicMode("none");
    renderUi();
    return;
  }

  if (event.target.closest("[data-finish-shift]")) {
    activeModal = null;
    if (game.state.completedShifts === 0) {
      game.dpForecast = solveGridDpToEnd({ ...game.state, cable: game.liveCable, parts: game.liveParts });
      if (!game.state.assets.branchDamaged) {
        game.selectedNightOrder = canAffordUpgrade(game, "inverter") ? "inverter" : null;
      } else {
        game.selectedNightOrder = canAffordUpgrade(game, "repair") ? "repair" : null;
      }
      game.phase = "intermission";
    } else {
      finishShiftAndApplyUpgrade(game, game.selectedNightOrder);
      if (game.phase === "lost") {
        triggerExplosionAt(world, 645, 575, "blast", "💥 АВАРИЯ СЕТИ!");
      } else if (game.phase === "won") {
        setMusicIntense(false);
        playSuccessSound();
      } else {
        playSuccessSound();
      }
    }
    renderUi();
    return;
  }

  if (event.target.closest("[data-commit-intermission]")) {
    finishShiftAndApplyUpgrade(game, game.selectedNightOrder);
    world.canteenFedShift = false;
    world.player.carrying = "none";
    activeModal = null;
    if (game.phase === "playing") playSuccessSound();
    renderUi();
    return;
  }

  const openCon = event.target.closest<HTMLElement>("[data-open-console]")?.dataset.openConsole;
  if (openCon) {
    openModal(openCon as LiveModal);
    return;
  }

  const liveProbe = event.target.closest<HTMLElement>("[data-live-probe]")?.dataset.liveProbe;
  if (liveProbe) {
    const { wear } = probeLiveDiesel(game, Number(liveProbe));
    playEngineProbeSound(wear);
    renderUi();
    return;
  }

  const dieselPlot = event.target.closest<SVGSVGElement>("[data-live-diesel-plot]");
  if (dieselPlot) {
    const rect = dieselPlot.getBoundingClientRect();
    const svgX = ((event.clientX - rect.left) / rect.width) * 640;
    const hi = Number(dieselPlot.dataset.hi ?? "1");
    const picked = Math.max(0.01, Math.min(hi - 0.01, ((svgX - 30) / 580) * hi));
    const { wear } = probeLiveDiesel(game, picked);
    playEngineProbeSound(wear);
    renderUi();
    return;
  }

  const batMode = event.target.closest<HTMLElement>("[data-live-battery]")?.dataset.liveBattery;
  if (batMode) {
    game.batteryMode = batMode as BatteryMode;
    playSwitchSound(batMode !== "reserve");
    renderUi();
    return;
  }

  const swId = event.target.closest<HTMLElement>("[data-live-switch]")?.dataset.liveSwitch;
  if (swId) {
    handleSwitchToggle(swId as LineSwitchId);
    return;
  }

  const lamStep = event.target.closest<HTMLElement>("[data-live-lam-step]")?.dataset.liveLamStep;
  if (lamStep) {
    game.pressureLambda = Math.max(0.45, Math.min(2.8, Math.round((game.pressureLambda + Number(lamStep)) * 100) / 100));
    game.manualBypass = null;
    const { overloaded } = getLiveAllocation(game);
    if (overloaded) triggerExplosionAt(world, 645, 575, "spark", "⚡ ПЕРЕГРУЗКА!");
    renderUi();
    return;
  }

  const craftFocus = event.target.closest<HTMLElement>("[data-craft-focus]")?.dataset.craftFocus;
  if (craftFocus) {
    game.craftFocus = craftFocus as CraftFocus;
    renderUi();
    return;
  }

  if (event.target.closest("[data-start-craft]")) {
    const res = startLiveCraft(game);
    if (!res.ok && res.reason) {
      triggerExplosionAt(world, 925, 915, "spark", res.reason);
    } else {
      playSwitchSound(true);
      activeModal = null;
      addFloatingCallout(world, 925, 860, "Станки запущены!", "#f5d78e");
    }
    renderUi();
    return;
  }

  const nightSel = event.target.closest<HTMLElement>("[data-select-night]")?.dataset.selectNight;
  if (nightSel) {
    game.selectedNightOrder = nightSel === "wait" ? null : (nightSel as RecoveryAction);
    playSwitchSound(true);
    renderUi();
  }
});

let lastTime = performance.now();
let hudTickAccum = 0;
let lastFuneralStage = -1;

function loop(now: number): void {
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  updateLiveWorld(world, game, dt, input, activeModal !== null, () => {
    activeModal = null;
    lastFuneralStage = -1;
    if (game.phase === "intermission") {
      game.dpForecast = solveGridDpToEnd({ ...game.state, cable: game.liveCable, parts: game.liveParts });
      game.selectedNightOrder = !game.state.assets.branchDamaged
        ? (canAffordUpgrade(game, "inverter") ? "inverter" : null)
        : (canAffordUpgrade(game, "repair") ? "repair" : null);
    } else if (game.state.completedShifts >= 1 && game.phase === "playing") {
      finishShiftAndApplyUpgrade(game, game.selectedNightOrder);
    }
    renderUi();
  });

  renderWorldCanvas(ctx, world, game);

  if (game.phase === "funeral") {
    const stage = getFuneralStage(world.funeralTimer);
    if (stage !== lastFuneralStage) {
      lastFuneralStage = stage;
      renderUi();
    } else {
      const clockEl = overlayLayer.querySelector<HTMLElement>("[data-funeral-clock]");
      if (clockEl) {
        const s = Math.min(34, Math.floor(world.funeralTimer));
        clockEl.textContent = `0:${String(s).padStart(2, "0")}`;
      }
    }
  } else {
    lastFuneralStage = -1;
  }

  // Refresh HUD timer & live resource numbers smoothly 4 times a second when no modal slider is being dragged
  hudTickAccum += dt;
  if (hudTickAccum >= 0.25 && activeModal === null) {
    hudTickAccum = 0;
    hudLayer.innerHTML = renderLiveHud(game, world);
  }

  requestAnimationFrame(loop);
}

renderUi();
requestAnimationFrame(loop);
