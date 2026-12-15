import { playSparkSound } from "../audio/sfx.ts";
import {
  MAX_CAMERA_ZOOM,
  MIN_CAMERA_ZOOM,
  OVERVIEW_ZOOM,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type CameraState,
  type InputState,
  type NpcEntity,
  type Vec2,
  type WorldSnapshot,
  type WorldState,
} from "./types.ts";
import { BUILD_SLOTS, BUILDING_ZONES } from "./villageLayout.ts";
import { getShiftEvent } from "../domain/mission.ts";

function createInitialNpcs(): NpcEntity[] {
  return [
    {
      id: "npc-anna",
      name: "Анна",
      jobTitle: "Повар столовой",
      role: "cook",
      activity: "working",
      happiness: 78,
      alive: true,
      causeOfDeath: null,
      x: 665,
      y: 355,
      waypoints: [
        { x: 665, y: 355 },
        { x: 825, y: 375 },
        { x: 985, y: 375 },
        { x: 665, y: 355 },
      ],
      restIndex: 0,
      waypointIndex: 1,
      waitTimer: 0.4,
      speed: 64,
      facing: 0,
      walkCycle: 0,
      color: "#c96c53",
      hatColor: "#f3e6cf",
      hairColor: "#543829",
      carryItem: "none",
      bubbleText: null,
      bubbleTimer: 0,
      rumor: "Когда в домах стабильный свет и хватает воды, настроение посёлка быстро растёт.",
    },
    {
      id: "npc-ivan",
      name: "Иван",
      jobTitle: "Смотритель насосной",
      role: "waterCarrier",
      activity: "working",
      happiness: 72,
      alive: true,
      causeOfDeath: null,
      x: 1260,
      y: 695,
      waypoints: [
        { x: 1375, y: 695 },
        { x: 1165, y: 695 },
        { x: 985, y: 375 },
        { x: 665, y: 375 },
      ],
      restIndex: 3,
      waypointIndex: 1,
      waitTimer: 0.8,
      speed: 72,
      facing: 0,
      walkCycle: 0,
      color: "#4d85a1",
      hatColor: "#d9ccb4",
      hairColor: "#332a24",
      carryItem: "bucket",
      bubbleText: null,
      bubbleTimer: 0,
      rumor: "Следи за расходом воды: каждая единица мощности на насосе даёт +0,6 воды за смену.",
    },
    {
      id: "npc-sergey",
      name: "Сергей",
      jobTitle: "Мастер цеха",
      role: "worker",
      activity: "hauling",
      happiness: 75,
      alive: true,
      causeOfDeath: null,
      x: 1060,
      y: 1020,
      waypoints: [
        { x: 925, y: 1020 },
        { x: 1295, y: 1020 },
        { x: 825, y: 695 },
        { x: 665, y: 375 },
      ],
      restIndex: 3,
      waypointIndex: 1,
      waitTimer: 0.6,
      speed: 74,
      facing: 0,
      walkCycle: 0,
      color: "#6b7391",
      hatColor: "#e2a743",
      hairColor: "#2e2c2a",
      carryItem: "crate",
      bubbleText: null,
      bubbleTimer: 0,
      rumor: "Цех перерабатывает металл и компоненты в кабель и детали для ремонта и развития.",
    },
    {
      id: "npc-olga",
      name: "Ольга",
      jobTitle: "Моторист дизеля",
      role: "worker",
      activity: "working",
      happiness: 80,
      alive: true,
      causeOfDeath: null,
      x: 420,
      y: 375,
      waypoints: [
        { x: 265, y: 375 },
        { x: 485, y: 375 },
        { x: 485, y: 695 },
        { x: 665, y: 375 },
      ],
      restIndex: 3,
      waypointIndex: 1,
      waitTimer: 1.0,
      speed: 70,
      facing: 0,
      walkCycle: 0,
      color: "#668c57",
      hatColor: "#e2a743",
      hairColor: "#75472f",
      carryItem: "wrench",
      bubbleText: null,
      bubbleTimer: 0,
      rumor: "Метод ломаных помогает найти экономичные обороты дизеля без лишних потерь.",
    },
    {
      id: "npc-max",
      name: "Максим",
      jobTitle: "Житель блока Б1",
      role: "resident",
      activity: "resting",
      happiness: 55,
      alive: true,
      causeOfDeath: null,
      x: 1320,
      y: 375,
      waypoints: [
        { x: 1365, y: 375 },
        { x: 1165, y: 375 },
        { x: 985, y: 375 },
        { x: 665, y: 375 },
      ],
      restIndex: 3,
      waypointIndex: 1,
      waitTimer: 0.3,
      speed: 62,
      facing: 0,
      walkCycle: 0,
      color: "#9a6c5a",
      hatColor: "#dfd3bf",
      hairColor: "#3a2e28",
      carryItem: "none",
      bubbleText: null,
      bubbleTimer: 0,
      rumor: "Наше ответвление Б1–Б2 оборвано штормом. Нужен проект ремонта из штаба развития!",
    },
    {
      id: "npc-dima",
      name: "Дима",
      jobTitle: "Монтёр подстанции",
      role: "worker",
      activity: "working",
      happiness: 79,
      alive: true,
      causeOfDeath: null,
      x: 645,
      y: 695,
      waypoints: [
        { x: 645, y: 695 },
        { x: 825, y: 695 },
        { x: 825, y: 375 },
        { x: 665, y: 375 },
      ],
      restIndex: 3,
      waypointIndex: 1,
      waitTimer: 0.5,
      speed: 68,
      facing: 0,
      walkCycle: 0,
      color: "#688276",
      hatColor: "#e5c171",
      hairColor: "#242220",
      carryItem: "wrench",
      bubbleText: null,
      bubbleTimer: 0,
      rumor: "На подстанции мощность распределяется по условиям ККТ между домами, насосом и цехом.",
    },
  ];
}

export function clampCamera(cam: CameraState): CameraState {
  const zoom = Math.max(MIN_CAMERA_ZOOM, Math.min(MAX_CAMERA_ZOOM, cam.zoom));
  const viewW = VIEW_WIDTH / zoom;
  const viewH = VIEW_HEIGHT / zoom;

  const x =
    viewW >= WORLD_WIDTH
      ? -(viewW - WORLD_WIDTH) / 2
      : Math.max(0, Math.min(WORLD_WIDTH - viewW, cam.x));
  const y =
    viewH >= WORLD_HEIGHT
      ? -(viewH - WORLD_HEIGHT) / 2
      : Math.max(0, Math.min(WORLD_HEIGHT - viewH, cam.y));

  return {
    x,
    y,
    zoom,
    overview: Math.abs(zoom - OVERVIEW_ZOOM) <= 0.015,
  };
}

export function createWorldState(): WorldState {
  const defaultZoom = 1.0;
  const startCenterX = 830;
  const startCenterY = 590;
  return {
    time: 0,
    shiftClock: 0,
    camera: clampCamera({
      x: startCenterX - VIEW_WIDTH / (2 * defaultZoom),
      y: startCenterY - VIEW_HEIGHT / (2 * defaultZoom),
      zoom: defaultZoom,
      overview: false,
    }),
    npcs: createInitialNpcs(),
    particles: [],
    callouts: [],
    faultZones: {},
    screenShake: 0,
    blackout: false,
    selectedNpcId: null,
    hoveredZoneId: null,
    hoveredPoleId: null,
    hoveredSlotId: null,
    lightningAlpha: 0,
    nextLightningIn: 11,
  };
}

export function focusCameraOnPoint(world: WorldState, wx: number, wy: number): void {
  if (world.camera.overview) return;
  world.camera = clampCamera({
    ...world.camera,
    x: wx - VIEW_WIDTH / (2 * world.camera.zoom),
    y: wy - VIEW_HEIGHT / (2 * world.camera.zoom),
  });
}

export function setOverviewCamera(world: WorldState, enabled: boolean): void {
  if (enabled) {
    world.camera = clampCamera({
      x: 0,
      y: 0,
      zoom: OVERVIEW_ZOOM,
      overview: true,
    });
  } else {
    const targetZoom = 1.0;
    const centerX = world.camera.x + VIEW_WIDTH / (2 * world.camera.zoom);
    const centerY = world.camera.y + VIEW_HEIGHT / (2 * world.camera.zoom);
    world.camera = clampCamera({
      x: centerX - VIEW_WIDTH / (2 * targetZoom),
      y: centerY - VIEW_HEIGHT / (2 * targetZoom),
      zoom: targetZoom,
      overview: false,
    });
  }
}

export function panCameraBy(world: WorldState, dxScreen: number, dyScreen: number): void {
  world.camera = clampCamera({
    ...world.camera,
    x: world.camera.x + dxScreen / world.camera.zoom,
    y: world.camera.y + dyScreen / world.camera.zoom,
  });
}

export function zoomCameraAt(world: WorldState, screenX: number, screenY: number, factor: number): void {
  const worldBefore = screenToWorld(world, screenX, screenY);
  const nextZoom = Math.max(MIN_CAMERA_ZOOM, Math.min(MAX_CAMERA_ZOOM, world.camera.zoom * factor));
  world.camera = clampCamera({
    x: worldBefore.x - screenX / nextZoom,
    y: worldBefore.y - screenY / nextZoom,
    zoom: nextZoom,
    overview: false,
  });
}

export function screenToWorld(world: WorldState, screenX: number, screenY: number): Vec2 {
  return {
    x: world.camera.x + screenX / world.camera.zoom,
    y: world.camera.y + screenY / world.camera.zoom,
  };
}

export function getAverageVillageHappiness(world: WorldState): number {
  const living = world.npcs.filter((n) => n.alive);
  if (living.length === 0) return 0;
  return Math.round(living.reduce((sum, n) => sum + n.happiness, 0) / living.length);
}

export function triggerAccidentBurst(
  world: WorldState,
  x: number,
  y: number,
  kind: "fire" | "short" | "explosion",
): void {
  const count = kind === "explosion" ? 36 : 22;
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = kind === "explosion" ? 45 + Math.random() * 140 : 30 + Math.random() * 80;
    const isSmoke = i % 3 === 0;
    world.particles.push({
      x: x + (Math.random() - 0.5) * 24,
      y: y + (Math.random() - 0.5) * 16,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (isSmoke ? 32 : 12),
      life: 0,
      maxLife: isSmoke ? 1.5 : 0.75,
      size: isSmoke ? 9 + Math.random() * 8 : 4 + Math.random() * 5,
      color: isSmoke
        ? "rgba(42, 38, 34, 0.72)"
        : kind === "short"
          ? Math.random() < 0.5 ? "#ffe985" : "#80d8ff"
          : Math.random() < 0.5 ? "#ff7a33" : "#ffcc4d",
      kind: isSmoke ? "smoke" : kind === "short" ? "spark" : "fire",
    });
  }
  if (kind === "explosion") {
    world.screenShake = Math.max(world.screenShake, 12);
    world.lightningAlpha = Math.max(world.lightningAlpha, 0.35);
  }
}

export function addFloatingCallout(
  world: WorldState,
  x: number,
  y: number,
  text: string,
  color = "#f6df9d",
): void {
  world.callouts.push({ x, y, text, color, life: 0, maxLife: 2.0 });
}

function spawnWorldParticles(world: WorldState, snapshot: WorldSnapshot, dt: number): void {
  const { particles } = world;
  const { switches, batteryMode, craftProgress, state } = snapshot;

  if (state.fuel > 0.01 && Math.random() < dt * 8) {
    particles.push({
      x: 215 + (Math.random() - 0.5) * 10,
      y: 205,
      vx: 12 + Math.random() * 8,
      vy: -26 - Math.random() * 14,
      life: 0,
      maxLife: 1.5,
      size: 5 + Math.random() * 5,
      color: "rgba(186, 175, 160, 0.34)",
      kind: "smoke",
    });
  }

  if (switches.residential && Math.random() < dt * 5) {
    particles.push({
      x: 940 + (Math.random() < 0.5 ? 0 : 90),
      y: 205,
      vx: 8,
      vy: -20,
      life: 0,
      maxLife: 1.5,
      size: 4 + Math.random() * 4,
      color: "rgba(210, 200, 188, 0.3)",
      kind: "smoke",
    });
  }

  if (Math.random() < dt * 5) {
    particles.push({
      x: 665 + (Math.random() - 0.5) * 18,
      y: 222,
      vx: (Math.random() - 0.5) * 8,
      vy: -20 - Math.random() * 10,
      life: 0,
      maxLife: 1.2,
      size: 4 + Math.random() * 3,
      color: "rgba(245, 232, 210, 0.32)",
      kind: "steam",
    });
  }

  if (state.assets.branchDamaged && Math.random() < dt * 9) {
    const angle = Math.random() * Math.PI * 2;
    const spd = 28 + Math.random() * 42;
    particles.push({
      x: 1175 + (Math.random() - 0.5) * 12,
      y: 255 + (Math.random() - 0.5) * 12,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd,
      life: 0,
      maxLife: 0.45,
      size: 2.5,
      color: Math.random() < 0.5 ? "#f5c25b" : "#e36846",
      kind: "spark",
    });
  }

  if (switches.pump && Math.random() < dt * 7) {
    particles.push({
      x: 1375 + (Math.random() - 0.5) * 34,
      y: 560,
      vx: (Math.random() - 0.5) * 18,
      vy: -22 - Math.random() * 12,
      life: 0,
      maxLife: 0.7,
      size: 2.5,
      color: "#6bb4cf",
      kind: "water",
    });
  }

  if (Math.random() < dt * 9) {
    particles.push({
      x: 1595 + Math.random() * 170,
      y: Math.random() * WORLD_HEIGHT,
      vx: 0,
      vy: 28,
      life: 0,
      maxLife: 1.8,
      size: 3,
      color: "rgba(182, 214, 224, 0.28)",
      kind: "ripple",
    });
  }

  if (switches.workshop && craftProgress !== null && Math.random() < dt * 16) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    particles.push({
      x: 925 + (Math.random() - 0.5) * 28,
      y: 890,
      vx: Math.cos(angle) * 58,
      vy: Math.sin(angle) * 58,
      life: 0,
      maxLife: 0.45,
      size: 2.6,
      color: "#ffd578",
      kind: "spark",
    });
  }

  if (batteryMode !== "reserve" && Math.random() < dt * 5) {
    particles.push({
      x: 285 + (Math.random() - 0.5) * 50,
      y: 875,
      vx: 0,
      vy: batteryMode === "charge" ? 18 : -18,
      life: 0,
      maxLife: 0.6,
      size: 2.5,
      color: batteryMode === "charge" ? "#8eb872" : "#e2a743",
      kind: "spark",
    });
  }

  const event = getShiftEvent(Math.min(state.completedShifts, 1));
  const rainRate = event.shiftNumber >= 2 ? 60 : 18;
  if (Math.random() < dt * rainRate) {
    particles.push({
      x: Math.random() * WORLD_WIDTH,
      y: -10,
      vx: -38,
      vy: 310,
      life: 0,
      maxLife: 3.4,
      size: 1.6,
      color: "rgba(210, 218, 224, 0.2)",
      kind: "rain",
    });
  }

  for (const [zoneId, fault] of Object.entries(world.faultZones)) {
    if (!fault) continue;
    const zone = BUILDING_ZONES.find((z) => z.id === zoneId);
    if (!zone) continue;
    if (Math.random() < dt * 16) {
      const isFire = fault === "fire" || fault === "overheat";
      particles.push({
        x: zone.x + (Math.random() - 0.5) * (zone.w * 0.65),
        y: zone.y - zone.h * 0.2,
        vx: (Math.random() - 0.5) * 28,
        vy: -34 - Math.random() * 35,
        life: 0,
        maxLife: isFire ? 0.85 : 1.2,
        size: isFire ? 4 + Math.random() * 5 : 6 + Math.random() * 6,
        color:
          fault === "short"
            ? "#ffe985"
            : Math.random() < 0.45
              ? "#ff6d2b"
              : "rgba(38, 34, 30, 0.65)",
        kind: fault === "short" ? "spark" : Math.random() < 0.45 ? "fire" : "smoke",
      });
    }
  }
}

function computeNpcHappiness(npc: NpcEntity, snapshot: WorldSnapshot, world: WorldState): number {
  if (!npc.alive) return 0;
  const { allocation, state, switches } = snapshot;
  let score = 66;
  if (!state.assets.branchDamaged && switches.branch) score += 16;
  if (switches.residential && allocation.residential >= 3) score += 14;
  else score -= 18;
  if (state.water >= 2.0) score += 4;
  if (state.water < 1.3) score -= 22;
  if (state.water <= 0.01) score -= 35;
  if (npc.role === "resident" && state.assets.branchDamaged) score -= 10;
  if (world.blackout) score -= 30;
  if (Object.keys(world.faultZones).length > 0) score -= 15;
  const deadCount = world.npcs.filter((n) => !n.alive).length;
  score -= deadCount * 16;
  return Math.max(5, Math.min(100, Math.round(score)));
}

function chooseNpcBubble(npc: NpcEntity, snapshot: WorldSnapshot, world: WorldState): string | null {
  if (!npc.alive) return null;
  const deadSomeone = world.npcs.find((n) => !n.alive);
  if (deadSomeone && Math.random() < 0.45) {
    return `${deadSomeone.name} не выжил(а)...`;
  }
  if (world.blackout) return "Полный блэкаут!";
  if (snapshot.state.assets.dieselDamaged) return "Дизель взорвался!";
  if (snapshot.state.water <= 0.05) return "Вода кончилась!";
  const { state, switches, craftProgress, placedUpgrade } = snapshot;
  if (npc.activity === "resting") {
    return !state.assets.branchDamaged && switches.branch ? "Спокойная смена" : "Перерыв в посёлке";
  }
  if (npc.role === "cook") return switches.residential ? "Обед горячий!" : "Грею на плитке";
  if (npc.role === "resident") {
    if (placedUpgrade === "repair") return "Опору Б1–Б2 уже ставят!";
    if (state.assets.branchDamaged) return "Ждём ремонт Б1–Б2";
    if (!switches.branch || !switches.residential) return "Ждём рубильник";
    return "Дома тепло!";
  }
  if (npc.role === "waterCarrier") {
    if (!switches.pump) return "Насос без тока";
    return state.water < 2 ? "Экономим воду" : "Насос качает!";
  }
  if (npc.role === "worker") {
    if (npc.id === "npc-olga" && (state.assets.inverterUpgraded || placedUpgrade === "inverter")) {
      return "Новый инвертор даёт +0,5!";
    }
    if (npc.id === "npc-olga" && (state.assets.batteryExpanded || placedUpgrade === "battery")) {
      return "Батарея расширена!";
    }
    if (npc.id === "npc-dima" && (!state.assets.branchDamaged || placedUpgrade === "repair")) {
      return "Линия Б1–Б2 под контролем!";
    }
    if (npc.id === "npc-sergey") {
      if (!switches.workshop) return "Цех отключён";
      return craftProgress !== null ? "Выпускаем партию!" : "Станки готовы";
    }
    return "Сеть под контролем";
  }
  return null;
}

function syncNpcRoutesWithBuiltObjects(world: WorldState, snapshot: WorldSnapshot): void {
  const { state, placedUpgrade } = snapshot;
  const activeUpgrades = {
    repair: !state.assets.branchDamaged || placedUpgrade === "repair",
    inverter: state.assets.inverterUpgraded || placedUpgrade === "inverter",
    battery: state.assets.batteryExpanded || placedUpgrade === "battery",
    greenhouse: state.assets.greenhouseBuilt || placedUpgrade === "greenhouse",
    purifier: state.assets.purifierBuilt || placedUpgrade === "purifier",
  };

  for (const slot of BUILD_SLOTS) {
    if (!activeUpgrades[slot.id]) continue;
    for (const npc of world.npcs) {
      const shouldVisit =
        (slot.id === "repair" && (npc.id === "npc-max" || npc.id === "npc-dima")) ||
        ((slot.id === "inverter" || slot.id === "battery") && npc.id === "npc-olga") ||
        (slot.id === "greenhouse" && (npc.id === "npc-sergey" || npc.id === "npc-anna")) ||
        (slot.id === "purifier" && npc.id === "npc-ivan");
      if (!shouldVisit) continue;
      const alreadyHas = npc.waypoints.some(
        (wp) => wp.x === slot.npcVisitPoint.x && wp.y === slot.npcVisitPoint.y,
      );
      if (!alreadyHas) {
        npc.waypoints = [...npc.waypoints, slot.npcVisitPoint];
      }
    }
  }
}

export function updateLiveWorld(
  world: WorldState,
  snapshot: WorldSnapshot,
  dt: number,
  input: InputState,
  modalOpen: boolean,
  isPlaying: boolean,
  timeSpeed: 0 | 1 | 2,
): void {
  const clampedDt = Math.min(0.05, Math.max(0.001, dt));

  // Free dispatcher camera panning with WASD / Arrows (works even while paused!)
  if (!modalOpen && isPlaying) {
    let camDx = 0;
    let camDy = 0;
    if (input.keys.has("KeyW") || input.keys.has("ArrowUp")) camDy -= 1;
    if (input.keys.has("KeyS") || input.keys.has("ArrowDown")) camDy += 1;
    if (input.keys.has("KeyA") || input.keys.has("ArrowLeft")) camDx -= 1;
    if (input.keys.has("KeyD") || input.keys.has("ArrowRight")) camDx += 1;
    if (camDx !== 0 || camDy !== 0) {
      const len = Math.hypot(camDx, camDy);
      const panSpeed = 520;
      panCameraBy(world, (camDx / len) * panSpeed * clampedDt, (camDy / len) * panSpeed * clampedDt);
    }
  }

  // Callouts always gently fade out
  for (let i = world.callouts.length - 1; i >= 0; i -= 1) {
    const c = world.callouts[i]!;
    c.life += clampedDt;
    c.y -= 18 * clampedDt;
    if (c.life >= c.maxLife) world.callouts.splice(i, 1);
  }

  const simDt = !isPlaying || modalOpen || timeSpeed === 0 ? 0 : clampedDt * timeSpeed;
  if (simDt <= 0) {
    return;
  }

  world.time += simDt;
  world.shiftClock += simDt;
  if (world.lightningAlpha > 0) {
    world.lightningAlpha = Math.max(0, world.lightningAlpha - simDt * 1.8);
  }
  if (world.screenShake > 0) {
    world.screenShake = Math.max(0, world.screenShake - clampedDt * 24);
  }

  world.nextLightningIn -= simDt;
  if (world.nextLightningIn <= 0) {
    world.nextLightningIn = 14 + Math.random() * 12;
    world.lightningAlpha = 0.22;
    playSparkSound();
  }

  // NPCs
  syncNpcRoutesWithBuiltObjects(world, snapshot);
  for (const npc of world.npcs) {
    npc.happiness = computeNpcHappiness(npc, snapshot, world);
    if (!npc.alive) {
      npc.bubbleText = null;
      continue;
    }

    if (npc.bubbleTimer > 0) {
      npc.bubbleTimer -= simDt;
      if (npc.bubbleTimer <= 0) npc.bubbleText = null;
    } else if (Math.random() < simDt * 0.22) {
      npc.bubbleText = chooseNpcBubble(npc, snapshot, world);
      npc.bubbleTimer = 2.4;
    }

    if (npc.waitTimer > 0) {
      npc.waitTimer -= simDt;
      if (npc.waypointIndex === npc.restIndex) {
        npc.activity = "resting";
      } else if (npc.role === "resident" && snapshot.state.assets.branchDamaged) {
        npc.activity = "chilling";
      } else {
        npc.activity = npc.carryItem === "crate" ? "hauling" : "working";
      }
      continue;
    }

    const wp = npc.waypoints[npc.waypointIndex]!;
    const tx = wp.x - npc.x;
    const ty = wp.y - npc.y;
    const dist = Math.hypot(tx, ty);
    if (dist < 6) {
      npc.waitTimer = npc.waypointIndex === npc.restIndex ? 2.0 : 0.8 + Math.random() * 1.1;
      npc.waypointIndex = (npc.waypointIndex + 1) % npc.waypoints.length;
      npc.walkCycle = 0;
    } else {
      const moodFactor = npc.happiness > 70 ? 1.05 : npc.happiness < 45 ? 0.82 : 0.95;
      npc.x += (tx / dist) * npc.speed * moodFactor * simDt;
      npc.y += (ty / dist) * npc.speed * moodFactor * simDt;
      npc.facing = Math.atan2(ty, tx);
      npc.walkCycle += simDt * 8.5;
      npc.activity = npc.carryItem === "crate" ? "hauling" : "working";
    }
  }

  spawnWorldParticles(world, snapshot, simDt);
  for (let i = world.particles.length - 1; i >= 0; i -= 1) {
    const p = world.particles[i]!;
    p.life += simDt;
    if (p.life >= p.maxLife) {
      world.particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * simDt;
    p.y += p.vy * simDt;
  }
}
