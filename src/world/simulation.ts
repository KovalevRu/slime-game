import {
  playBugHitSound,
  playCraftSound,
  playExplosionSound,
  playPickupSwordSound,
  playScreamSound,
  playSparkSound,
  playSuccessSound,
  playSwordSlashSound,
  setMusicIntense,
  setMusicMode,
} from "../audio/sfx.ts";
import {
  SHIFT_DURATION_SECONDS,
  getLiveAllocation,
  spawnBuildingHazardSafe,
} from "./worldHooks.ts";
import { BUILDING_ZONES, SWITCH_POLES } from "./villageLayout.ts";
import {
  VIEW_HEIGHT,
  VIEW_WIDTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type BugEntity,
  type GraveSite,
  type InputState,
  type InteractTarget,
  type NpcEntity,
  type WorldState,
} from "./types.ts";
import { dieselCost } from "../algorithms/index.ts";
import { getShiftEvent } from "../domain/mission.ts";
import { getBatteryRateLimit } from "../domain/model.ts";
import type { LiveGame } from "../game/engine.ts";

function createInitialNpcs(): NpcEntity[] {
  return [
    {
      id: "npc-anna",
      name: "Анна",
      jobTitle: "Повар столовой",
      role: "cook",
      activity: "working",
      hp: 100,
      maxHp: 100,
      alive: true,
      hurtTimer: 0,
      hunger: 92,
      happiness: 78,
      x: 665,
      y: 355,
      waypoints: [
        { x: 665, y: 355 },
        { x: 825, y: 375 },
        { x: 985, y: 375 },
        { x: 665, y: 355 },
      ],
      canteenIndex: 0,
      workIndex: 0,
      waypointIndex: 1,
      waitTimer: 0.4,
      speed: 64,
      facing: 0,
      walkCycle: 0,
      color: "#c96c53",
      hatColor: "#f3e6cf",
      hairColor: "#543829",
      carryItem: "soup",
      bubbleText: null,
      bubbleTimer: 0,
      rumor: "Жми [E] у столовой, чтобы накормить смену! Сытые рабочие быстрее чинят и крафтят.",
    },
    {
      id: "npc-ivan",
      name: "Иван",
      jobTitle: "Смотритель насосной",
      role: "waterCarrier",
      activity: "working",
      hp: 100,
      maxHp: 100,
      alive: true,
      hurtTimer: 0,
      hunger: 76,
      happiness: 72,
      x: 1260,
      y: 695,
      waypoints: [
        { x: 1375, y: 695 },
        { x: 1165, y: 695 },
        { x: 985, y: 375 },
        { x: 665, y: 375 },
      ],
      canteenIndex: 3,
      workIndex: 0,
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
      rumor: "Следи за баками! Если вода упадёт до нуля, посёлок не переживёт смену.",
    },
    {
      id: "npc-sergey",
      name: "Сергей",
      jobTitle: "Мастер цеха",
      role: "worker",
      activity: "hauling",
      hp: 100,
      maxHp: 100,
      alive: true,
      hurtTimer: 0,
      hunger: 68,
      happiness: 75,
      x: 1060,
      y: 1020,
      waypoints: [
        { x: 925, y: 1020 },
        { x: 1295, y: 1020 },
        { x: 825, y: 695 },
        { x: 665, y: 375 },
      ],
      canteenIndex: 3,
      workIndex: 0,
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
      rumor: "Запускай станки в Мастерской! Готовую катушку кабеля подбери с паллеты и неси к обрыву Б1–Б2.",
    },
    {
      id: "npc-olga",
      name: "Ольга",
      jobTitle: "Моторист дизеля",
      role: "worker",
      activity: "working",
      hp: 100,
      maxHp: 100,
      alive: true,
      hurtTimer: 0,
      hunger: 81,
      happiness: 80,
      x: 420,
      y: 375,
      waypoints: [
        { x: 265, y: 375 },
        { x: 485, y: 375 },
        { x: 485, y: 695 },
        { x: 665, y: 375 },
      ],
      canteenIndex: 3,
      workIndex: 0,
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
      rumor: "Не гони дизель в резонанс! На средних оборотах около 0,57 он тише и почти не жжёт солярку.",
    },
    {
      id: "npc-max",
      name: "Максим",
      jobTitle: "Житель блока Б1",
      role: "resident",
      activity: "resting",
      hp: 100,
      maxHp: 100,
      alive: true,
      hurtTimer: 0,
      hunger: 64,
      happiness: 55,
      x: 1320,
      y: 375,
      waypoints: [
        { x: 1365, y: 375 },
        { x: 1165, y: 375 },
        { x: 985, y: 375 },
        { x: 665, y: 375 },
      ],
      canteenIndex: 3,
      workIndex: 0,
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
      rumor: "Дома Б1–Б2 мёрзнут без света! Почини провод на столбе и щёлкни рубильник!",
    },
    {
      id: "npc-dima",
      name: "Дима",
      jobTitle: "Монтёр подстанции",
      role: "worker",
      activity: "working",
      hp: 100,
      maxHp: 100,
      alive: true,
      hurtTimer: 0,
      hunger: 84,
      happiness: 79,
      x: 645,
      y: 695,
      waypoints: [
        { x: 645, y: 695 },
        { x: 825, y: 695 },
        { x: 825, y: 375 },
        { x: 665, y: 375 },
      ],
      canteenIndex: 3,
      workIndex: 0,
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
      rumor: "Если перегрузишь подстанцию — через 4 секунды рванут трансформаторы! Держи батарею наготове.",
    },
  ];
}

export function createWorldState(): WorldState {
  const startX = 645;
  const startY = 445;
  return {
    time: 0,
    shiftClock: 0,
    camera: {
      x: Math.max(0, Math.min(WORLD_WIDTH - VIEW_WIDTH, startX - VIEW_WIDTH / 2)),
      y: Math.max(0, Math.min(WORLD_HEIGHT - VIEW_HEIGHT, startY - VIEW_HEIGHT / 2)),
    },
    player: {
      x: startX,
      y: startY,
      vx: 0,
      vy: 0,
      facing: 0,
      walkCycle: 0,
      target: null,
      carrying: "none",
      hp: 100,
      maxHp: 100,
      hasSword: false,
      slashTimer: 0,
      slashCooldown: 0,
      slashAngle: 0,
      hurtTimer: 0,
    },
    npcs: createInitialNpcs(),
    bugs: [],
    swordPedestal: { x: 870, y: 990, taken: false },
    particles: [],
    explosions: [],
    scorchDecals: [],
    bloodDecals: [],
    callouts: [],
    hazard: null,
    hazardCooldown: 14,
    shakeTimer: 0,
    shakeIntensity: 0,
    nearestTarget: null,
    selectedNpcId: null,
    canteenFedShift: false,
    branchSpliced: false,
    bugsKilled: 0,
    graves: [],
    funeralTimer: 0,
    funeralDelayTimer: 0,
    playerDownTimer: 0,
  };
}

function beginFuneralTransition(world: WorldState, game: LiveGame, reason: string): void {
  game.phase = "funeral_fade";
  game.lossReason = reason;
  world.hazard = null;
  world.shakeTimer = 0;
  world.funeralTimer = 0;
  world.funeralDelayTimer = 0;
  setMusicMode("none");
}

function enterFuneralCutscene(world: WorldState, game: LiveGame, reason: string): void {
  game.phase = "funeral";
  game.lossReason = reason;
  world.hazard = null;
  world.shakeTimer = 0;
  world.funeralTimer = 0;
  world.funeralDelayTimer = 0;
  setMusicMode("funeral");

  const fallen: Array<{ name: string; role: string; isHero: boolean }> = world.npcs
    .filter((n) => !n.alive)
    .map((n) => ({ name: n.name, role: n.jobTitle, isHero: false }));

  if (world.player.hp <= 0) {
    fallen.push({ name: "Инженер (Вы)", role: "Дежурный смены", isHero: true });
  }

  const slots: Array<{ x: number; y: number }> = [
    { x: 420, y: 310 },
    { x: 610, y: 400 },
    { x: 810, y: 485 },
    { x: 1005, y: 585 },
    { x: 1190, y: 690 },
    { x: 1365, y: 785 },
    { x: 1495, y: 860 },
  ];

  world.graves = fallen.map(
    (entry, idx): GraveSite => ({
      x: slots[idx % slots.length]!.x,
      y: slots[idx % slots.length]!.y,
      name: entry.name,
      role: entry.role,
      isHero: entry.isHero,
    }),
  );
  world.camera.x = 0;
  world.camera.y = 0;
}

export function getAverageVillageHappiness(world: WorldState): number {
  const alive = world.npcs.filter((n) => n.alive);
  if (alive.length === 0) return 0;
  return Math.round(alive.reduce((sum, n) => sum + n.happiness, 0) / alive.length);
}

function addBloodSplatter(
  world: WorldState,
  x: number,
  y: number,
  count: number,
  color: string,
  kind: "blood" | "ichor",
  withDecal = true,
): void {
  if (withDecal) {
    world.bloodDecals.push({
      x: x + (Math.random() - 0.5) * 14,
      y: y + (Math.random() - 0.5) * 14,
      radius: kind === "blood" ? 10 + Math.random() * 10 : 8 + Math.random() * 8,
      color: kind === "blood" ? "rgba(150, 16, 20, 0.72)" : "rgba(86, 152, 46, 0.65)",
    });
    if (world.bloodDecals.length > 56) world.bloodDecals.shift();
  }
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 45 + Math.random() * 115;
    world.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0,
      maxLife: 0.35 + Math.random() * 0.25,
      size: 2.8 + Math.random() * 3,
      color,
      kind,
    });
  }
}

export function spawnBugSwarm(world: WorldState, x: number, y: number, count = 4): void {
  for (let i = 0; i < count; i += 1) {
    const isBoss = i === count - 1 && count >= 3;
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const dist = 24 + Math.random() * 26;
    const pos = clampPositionWithCollisions(x + Math.cos(angle) * dist, y + Math.sin(angle) * dist, 15);
    const maxHp = isBoss ? 120 : 70;
    const bug: BugEntity = {
      id: `bug-${Math.round(world.time * 100)}-${i}-${Math.floor(Math.random() * 999)}`,
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      hp: maxHp,
      maxHp,
      speed: isBoss ? 126 : 152 + Math.random() * 20,
      facing: angle,
      legCycle: Math.random() * 6,
      attackCooldown: 0.45,
      hurtTimer: 0,
      isBoss,
    };
    world.bugs.push(bug);
    addBloodSplatter(world, pos.x, pos.y, 6, "#85c752", "ichor", false);
  }
  setMusicIntense(true);
  playScreamSound();
  addFloatingCallout(
    world,
    x,
    y - 52,
    world.player.hasSword
      ? "🐛 ЖУКИ ПОЛЕЗЛИ ИЗ РАЗЛОМА! РУБИ [Пробел]!"
      : "🐛 ЖУКИ ПОЛЕЗЛИ! ХВАТАЙ МЕЧ В МАСТЕРСКОЙ!",
    "#ff7660",
  );
}

export function performSwordSlash(world: WorldState): boolean {
  const { player } = world;
  if (!player.hasSword) {
    addFloatingCallout(world, player.x, player.y - 34, "Меч лежит у Мастерской (южнее центра)!", "#f2c36b");
    return false;
  }
  if (player.slashCooldown > 0) return false;

  player.slashTimer = 0.22;
  player.slashCooldown = 0.34;
  player.slashAngle = player.facing;
  playSwordSlashSound();

  let hitAny = false;
  for (let i = world.bugs.length - 1; i >= 0; i -= 1) {
    const bug = world.bugs[i]!;
    const dx = bug.x - player.x;
    const dy = bug.y - player.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 116) continue;

    const toBug = Math.atan2(dy, dx);
    let diff = toBug - player.facing;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    if (dist <= 56 || Math.abs(diff) <= 1.25) {
      hitAny = true;
      const dmg = 42;
      bug.hp -= dmg;
      bug.hurtTimer = 0.18;
      const pushDist = dist > 1 ? 26 : 0;
      if (pushDist > 0) {
        const pushed = clampPositionWithCollisions(
          bug.x + (dx / dist) * pushDist,
          bug.y + (dy / dist) * pushDist,
          15,
        );
        bug.x = pushed.x;
        bug.y = pushed.y;
      }
      addBloodSplatter(world, bug.x, bug.y, 9, "#8cd959", "ichor", true);

      if (bug.hp <= 0) {
        world.bugs.splice(i, 1);
        world.bugsKilled += 1;
        addBloodSplatter(world, bug.x, bug.y, 16, "#7ac246", "ichor", true);
        addFloatingCallout(
          world,
          bug.x,
          bug.y - 22,
          bug.isBoss ? "☠ МАТКА ЖУКОВ УБИТА!" : "✕ Жук зарублен!",
          "#bdf084",
        );
      }
    }
  }

  if (hitAny) {
    playBugHitSound();
    world.shakeTimer = Math.max(world.shakeTimer, 0.12);
    world.shakeIntensity = Math.max(world.shakeIntensity, 4);
  }
  if (world.bugs.length === 0) {
    setMusicIntense(false);
  }
  return hitAny;
}

export function addFloatingCallout(
  world: WorldState,
  x: number,
  y: number,
  text: string,
  color = "#f6dc9b",
): void {
  world.callouts.push({ x, y, text, color, life: 0, maxLife: 2.2 });
}

export function triggerExplosionAt(
  world: WorldState,
  x: number,
  y: number,
  kind: "spark" | "blast",
  label: string,
  spawnBugs = kind === "blast",
): void {
  if (kind === "blast") playExplosionSound();
  else playSparkSound();

  world.explosions.push({
    x,
    y,
    life: 0,
    maxLife: kind === "blast" ? 1.25 : 0.7,
    maxRadius: kind === "blast" ? 140 : 62,
    kind,
    label,
  });

  world.shakeTimer = kind === "blast" ? 0.65 : 0.25;
  world.shakeIntensity = kind === "blast" ? 13 : 5;

  if (kind === "blast") {
    world.scorchDecals.push({ x, y, radius: 40 + Math.random() * 14 });
    if (world.scorchDecals.length > 10) world.scorchDecals.shift();
    if (spawnBugs && world.bugs.length < 14) {
      spawnBugSwarm(world, x, y, 4);
    }
  }

  const count = kind === "blast" ? 50 : 18;
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (kind === "blast" ? 100 : 50) + Math.random() * (kind === "blast" ? 155 : 85);
    world.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (kind === "blast" ? 24 : 0),
      life: 0,
      maxLife: (kind === "blast" ? 0.9 : 0.5) + Math.random() * 0.35,
      size: kind === "blast" ? 4.5 + Math.random() * 6 : 2.5 + Math.random() * 2.5,
      color: i % 3 === 0 ? "#ffdf78" : i % 3 === 1 ? "#e8633a" : "rgba(65, 58, 52, 0.85)",
      kind: i % 3 === 2 ? "smoke" : "fire",
    });
  }
}

function clampPositionWithCollisions(x: number, y: number, radius = 18): { x: number; y: number } {
  let nx = Math.max(40, Math.min(WORLD_WIDTH - 240, x));
  let ny = Math.max(45, Math.min(WORLD_HEIGHT - 45, y));

  for (const zone of BUILDING_ZONES) {
    const halfW = zone.w / 2 - 4;
    const halfH = zone.h / 2 - 4;
    const left = zone.x - halfW - radius;
    const right = zone.x + halfW + radius;
    const top = zone.y - halfH - radius;
    const bottom = zone.y + halfH + radius;
    if (nx > left && nx < right && ny > top && ny < bottom) {
      const dxLeft = Math.abs(nx - left);
      const dxRight = Math.abs(right - nx);
      const dyTop = Math.abs(ny - top);
      const dyBottom = Math.abs(bottom - ny);
      const minD = Math.min(dxLeft, dxRight, dyTop, dyBottom);
      if (minD === dxLeft) nx = left;
      else if (minD === dxRight) nx = right;
      else if (minD === dyTop) ny = top;
      else ny = bottom;
    }
  }
  return { x: nx, y: ny };
}

export function findNearestInteractable(world: WorldState): InteractTarget | null {
  const { x, y } = world.player;
  if (world.hazard && Math.hypot(x - world.hazard.x, y - world.hazard.y) <= 112) {
    return { kind: "hazard", hazard: world.hazard };
  }

  let bestTarget: InteractTarget | null = null;
  let bestDist = Infinity;

  for (const pole of SWITCH_POLES) {
    const d = Math.hypot(x - pole.x, y - pole.y);
    if (d <= pole.interactRadius && d < bestDist) {
      bestDist = d;
      bestTarget = { kind: "switch", pole };
    }
  }
  if (bestTarget) return bestTarget;

  for (const zone of BUILDING_ZONES) {
    const d = Math.hypot(x - zone.x, y - zone.y);
    if (d <= zone.interactRadius && d < bestDist) {
      bestDist = d;
      bestTarget = { kind: "building", zone };
    }
  }
  if (bestTarget) return bestTarget;

  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    const d = Math.hypot(x - npc.x, y - npc.y);
    if (d <= 62 && d < bestDist) {
      bestDist = d;
      bestTarget = { kind: "npc", npc };
    }
  }
  return bestTarget;
}

function spawnWorldParticles(world: WorldState, game: LiveGame, dt: number): void {
  const { particles } = world;
  const { switches, batteryMode, craftJob, state } = game;

  // Diesel exhaust (darker/faster if hot!)
  if (game.liveFuel > 0.01 && Math.random() < dt * (7 + game.dieselHeat * 0.12)) {
    particles.push({
      x: 215 + (Math.random() - 0.5) * 10,
      y: 205,
      vx: 12 + Math.random() * 8,
      vy: -26 - Math.random() * 14,
      life: 0,
      maxLife: 1.5,
      size: 5 + Math.random() * 5,
      color: game.dieselHeat > 60 ? "rgba(65, 58, 52, 0.55)" : "rgba(186, 175, 160, 0.34)",
      kind: "smoke",
    });
  }

  // House chimney smoke when powered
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

  // Canteen steam
  if (Math.random() < dt * 6) {
    particles.push({
      x: 665 + (Math.random() - 0.5) * 18,
      y: 222,
      vx: (Math.random() - 0.5) * 8,
      vy: -20 - Math.random() * 10,
      life: 0,
      maxLife: 1.2,
      size: 4 + Math.random() * 3,
      color: "rgba(245, 232, 210, 0.35)",
      kind: "steam",
    });
  }

  // Broken branch sparks
  if (state.assets.branchDamaged && Math.random() < dt * 11) {
    const angle = Math.random() * Math.PI * 2;
    const spd = 30 + Math.random() * 50;
    particles.push({
      x: 1175 + (Math.random() - 0.5) * 12,
      y: 255 + (Math.random() - 0.5) * 12,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd,
      life: 0,
      maxLife: 0.45,
      size: 2.6,
      color: Math.random() < 0.5 ? "#f5c25b" : "#e36846",
      kind: "spark",
    });
  }

  // Overload sparks on Substation!
  if (game.overloadTimer > 0.2 && Math.random() < dt * 18) {
    const angle = Math.random() * Math.PI * 2;
    particles.push({
      x: 645 + (Math.random() - 0.5) * 60,
      y: 575 + (Math.random() - 0.5) * 40,
      vx: Math.cos(angle) * 65,
      vy: Math.sin(angle) * 65,
      life: 0,
      maxLife: 0.4,
      size: 3,
      color: "#ffd068",
      kind: "spark",
    });
  }

  // Pump splashes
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

  // River ripples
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

  // Workshop welding sparks when crafting
  if (switches.workshop && craftJob && Math.random() < dt * 22) {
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
  const rainRate = event.shiftNumber >= 2 ? 75 : 22;
  if (Math.random() < dt * rainRate) {
    particles.push({
      x: world.camera.x + Math.random() * VIEW_WIDTH,
      y: world.camera.y - 10,
      vx: -38,
      vy: 310,
      life: 0,
      maxLife: 2.6,
      size: 1.6,
      color: "rgba(210, 218, 224, 0.22)",
      kind: "rain",
    });
  }
}

function computeNpcHappiness(npc: NpcEntity, game: LiveGame, world: WorldState): number {
  if (!npc.alive) return 0;
  const { allocation } = getLiveAllocation(game);
  let score = 62;
  if (!game.state.assets.branchDamaged && game.switches.branch) score += 16;
  if (game.switches.residential && allocation.residential >= 3) score += 12;
  else score -= 18;
  if (game.liveWater >= 2.0) score += 5;
  if (game.liveWater < 1.3) score -= 20;
  if (world.canteenFedShift) score += 8;
  if (npc.hunger < 35) score -= 15;
  if (world.hazard) score -= 10;
  if (world.bugs.length > 0) score -= 24;
  return Math.max(5, Math.min(100, Math.round(score)));
}

function chooseNpcBubble(npc: NpcEntity, game: LiveGame, world: WorldState): string | null {
  if (!npc.alive) return null;
  if (world.bugs.length > 0) {
    const screams = ["АААА! ЖУКИ!!", "ПОМОГИТЕ!!", "ОНИ ПРОРВАЛИСЬ!", "БЕГИТЕ!!"];
    return screams[Math.floor(Math.random() * screams.length)]!;
  }
  if (world.hazard) return "Пожар на станции!!";
  if (npc.activity === "eating") return game.liveWater >= 1.5 ? "Горячий суп, класс!" : "Сухпаёк...";
  if (npc.role === "cook") return game.switches.residential ? "Обед горячий!" : "Грею на плитке";
  if (npc.role === "resident") {
    if (game.state.assets.branchDamaged) return "Свет оборвало!";
    if (!game.switches.branch || !game.switches.residential) return "Ждём рубильник!";
    return "Дома тепло!";
  }
  if (npc.role === "waterCarrier") {
    if (!game.switches.pump) return "Насос без тока!";
    return game.liveWater < 2 ? "Экономим воду" : "Насос качает!";
  }
  if (npc.role === "worker") {
    if (npc.id === "npc-sergey") {
      if (!game.switches.workshop) return "Станки встали";
      return game.craftJob ? "Точим кабель!" : "Цех свободен";
    }
    return game.dieselHeat > 60 ? "Дизель кипит!" : "Слежу за сетью";
  }
  return null;
}

export function updateLiveWorld(
  world: WorldState,
  game: LiveGame,
  dt: number,
  input: InputState,
  modalOpen: boolean,
  onShiftEnded: () => void,
): void {
  const clampedDt = Math.min(0.05, Math.max(0.001, dt));
  world.time += clampedDt;
  if (world.shakeTimer > 0) world.shakeTimer = Math.max(0, world.shakeTimer - clampedDt);
  if (game.lightningAlpha > 0) game.lightningAlpha = Math.max(0, game.lightningAlpha - clampedDt * 1.8);

  // Active real-time simulation during shift!
  if (game.phase === "funeral_fade") {
    world.funeralTimer += clampedDt;
    const slowDt = clampedDt * 0.28;
    for (let i = world.particles.length - 1; i >= 0; i -= 1) {
      const p = world.particles[i]!;
      p.life += slowDt;
      if (p.life >= p.maxLife) {
        world.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * slowDt;
      p.y += p.vy * slowDt;
    }
    if (world.funeralTimer >= 2.3) {
      enterFuneralCutscene(world, game, game.lossReason ?? "");
      onShiftEnded();
    }
    return;
  }

  if (game.phase === "funeral") {
    world.funeralTimer += clampedDt;
    const progress = Math.min(1, world.funeralTimer / 34);
    const eased = progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;
    world.camera.x = (WORLD_WIDTH - VIEW_WIDTH) * eased;
    world.camera.y = (WORLD_HEIGHT - VIEW_HEIGHT) * eased + Math.sin(world.funeralTimer * 0.45) * 14;

    if (Math.random() < clampedDt * 60) {
      world.particles.push({
        x: world.camera.x + Math.random() * VIEW_WIDTH,
        y: world.camera.y - 10,
        vx: -28,
        vy: 280,
        life: 0,
        maxLife: 2.8,
        size: 1.5,
        color: "rgba(220, 220, 220, 0.28)",
        kind: "rain",
      });
    }
    for (let i = world.particles.length - 1; i >= 0; i -= 1) {
      const p = world.particles[i]!;
      p.life += clampedDt;
      if (p.life >= p.maxLife) {
        world.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
    }
    return;
  }

  if (game.phase === "playing" && !modalOpen) {
    world.shiftClock += clampedDt;
    game.shiftTimeLeft = Math.max(0, game.shiftTimeLeft - clampedDt);

    // 1. Fuel burn & diesel resonance heating
    const fuelBurnRate = (0.2 + 0.8 * game.dieselLoad) / SHIFT_DURATION_SECONDS;
    game.liveFuel = Math.max(0, game.liveFuel - fuelBurnRate * clampedDt);
    if (game.liveFuel <= 0) game.dieselLoad = 0;

    const wear = dieselCost(game.dieselLoad);
    if (wear > 0.28 && game.liveFuel > 0) {
      game.dieselHeat = Math.min(100, game.dieselHeat + clampedDt * (wear - 0.25) * 42);
      if (game.dieselHeat >= 100) {
        game.dieselHeat = 40;
        triggerExplosionAt(world, 265, 255, "blast", "💥 ПЕРЕГРЕВ ДИЗЕЛЯ!");
        spawnBuildingHazardSafe(world, "diesel", "Горит выхлоп дизеля");
      }
    } else {
      game.dieselHeat = Math.max(10, game.dieselHeat - clampedDt * 8);
    }

    // 2. Battery charge/discharge
    const rate = getBatteryRateLimit(game.state) / SHIFT_DURATION_SECONDS;
    if (game.batteryMode === "discharge") {
      game.liveBattery = Math.max(0, game.liveBattery - rate * clampedDt);
      if (game.liveBattery <= 0.005) game.batteryMode = "reserve";
    } else if (game.batteryMode === "charge") {
      game.liveBattery = Math.min(game.state.batteryCapacity, game.liveBattery + rate * clampedDt);
      if (game.liveBattery >= game.state.batteryCapacity - 0.005) game.batteryMode = "reserve";
    }

    // 3. Substation load & overload check
    const { allocation, overloaded } = getLiveAllocation(game);
    if (overloaded) {
      game.overloadTimer += clampedDt;
      if (game.overloadTimer >= 4.5) {
        game.overloadTimer = 0;
        game.switches.workshop = false;
        game.switches.pump = false;
        triggerExplosionAt(world, 645, 575, "blast", "💥 ПЕРЕГРУЗКА! АВТОМАТ ВЫБИЛО!");
      }
    } else {
      game.overloadTimer = Math.max(0, game.overloadTimer - clampedDt * 2);
    }

    // 4. Water drain & pump refill
    const waterDrain = (1.5 / SHIFT_DURATION_SECONDS) * clampedDt;
    const waterRefill = game.switches.pump ? ((0.6 * allocation.pump) / SHIFT_DURATION_SECONDS) * clampedDt : 0;
    game.liveWater = Math.max(0, game.liveWater + waterRefill - waterDrain);
    if (game.liveWater <= 0.001) {
      const hasCasualties = world.npcs.some((n) => !n.alive);
      triggerExplosionAt(world, 1375, 590, "blast", "💥 НАСОС ВСТАЛ — ВОДЫ НЕТ!", false);
      if (hasCasualties) {
        beginFuneralTransition(world, game, "В посёлке кончилась вода, и погибли люди.");
      } else {
        game.phase = "lost";
        game.lossReason = "В посёлке полностью закончилась вода!";
        setMusicMode("none");
      }
      onShiftEnded();
      return;
    }

    // 5. Workshop live crafting
    if (game.craftJob && game.switches.workshop) {
      game.craftJob.progress += clampedDt / game.craftJob.duration;
      if (game.craftJob.progress >= 1) {
        const done = game.craftJob;
        game.craftJob = null;
        game.liveCable += done.cable;
        game.liveParts += done.parts;
        playCraftSound();
        addFloatingCallout(
          world,
          925,
          860,
          `✓ Готово: +${done.cable.toFixed(1)} каб., +${done.parts.toFixed(1)} запч.!`,
          "#d6ecc8",
        );
        // Spawn physical cable reel pickup on workshop pallet if branch still damaged!
        if (game.state.assets.branchDamaged && done.cable >= 0.5 && game.pickups.length < 3) {
          game.pickups.push({
            id: `pickup-${Math.round(world.time * 100)}`,
            kind: "cable",
            x: 995,
            y: 995,
            label: "Катушка кабеля",
          });
        }
      }
    }

    // 6. Storm lightning & hazards
    game.nextLightningIn -= clampedDt;
    if (game.nextLightningIn <= 0) {
      game.nextLightningIn = 10 + Math.random() * 10;
      game.lightningAlpha = 0.5;
      playSparkSound();
    }

    if (world.hazard) {
      world.hazard.timer -= clampedDt;
      if (Math.random() < clampedDt * 18) {
        world.particles.push({
          x: world.hazard.x + (Math.random() - 0.5) * 34,
          y: world.hazard.y + (Math.random() - 0.5) * 20,
          vx: (Math.random() - 0.5) * 24,
          vy: -38 - Math.random() * 28,
          life: 0,
          maxLife: 0.65,
          size: 5 + Math.random() * 5,
          color: Math.random() < 0.5 ? "#ff7a3b" : "#ffd25a",
          kind: "fire",
        });
      }
      if (world.hazard.timer <= 0) {
        const h = world.hazard;
        world.hazard = null;
        world.hazardCooldown = 20;
        triggerExplosionAt(world, h.x, h.y, "blast", `💥 ВЗРЫВ: ${h.title}!`);
        if (h.zoneId === "pump") game.switches.pump = false;
        if (h.zoneId === "substation") game.switches.workshop = false;
      }
    } else {
      world.hazardCooldown -= clampedDt;
      if (world.hazardCooldown <= 0) {
        world.hazardCooldown = 22 + Math.random() * 12;
        const candidates = [
          { zoneId: "substation", title: "Искрит трансформатор" },
          { zoneId: "diesel", title: "Перегрев глушителя" },
          { zoneId: "pump", title: "Забилась решётка насоса" },
        ];
        const pick = candidates[Math.floor(Math.random() * candidates.length)]!;
        spawnBuildingHazardSafe(world, pick.zoneId, pick.title);
      }
    }

    // End of shift clock
    if (game.shiftTimeLeft <= 0) {
      if (world.npcs.some((n) => !n.alive)) {
        beginFuneralTransition(world, game, "Смена закончилась, но посёлок потерял людей.");
      } else if (game.state.completedShifts === 0) {
        game.phase = "intermission";
      }
      onShiftEnded();
      return;
    }
  }

  // Player movement
  const player = world.player;
  if (player.slashTimer > 0) player.slashTimer = Math.max(0, player.slashTimer - clampedDt);
  if (player.slashCooldown > 0) player.slashCooldown = Math.max(0, player.slashCooldown - clampedDt);
  if (player.hurtTimer > 0) player.hurtTimer = Math.max(0, player.hurtTimer - clampedDt);
  let dx = 0;
  let dy = 0;
  if (!modalOpen && game.phase === "playing" && player.hp > 0) {
    if (input.keys.has("KeyW") || input.keys.has("ArrowUp")) dy -= 1;
    if (input.keys.has("KeyS") || input.keys.has("ArrowDown")) dy += 1;
    if (input.keys.has("KeyA") || input.keys.has("ArrowLeft")) dx -= 1;
    if (input.keys.has("KeyD") || input.keys.has("ArrowRight")) dx += 1;
  }

  const speed = player.carrying === "cable" ? 225 : 275;
  if (dx !== 0 || dy !== 0) {
    player.target = null;
    const len = Math.hypot(dx, dy);
    player.vx = (dx / len) * speed;
    player.vy = (dy / len) * speed;
  } else if (!modalOpen && game.phase === "playing" && player.hp > 0 && player.target) {
    const tx = player.target.x - player.x;
    const ty = player.target.y - player.y;
    const dist = Math.hypot(tx, ty);
    if (dist < 10) {
      player.target = null;
      player.vx = 0;
      player.vy = 0;
    } else {
      player.vx = (tx / dist) * speed;
      player.vy = (ty / dist) * speed;
    }
  } else {
    player.vx = 0;
    player.vy = 0;
  }

  if (Math.abs(player.vx) > 1 || Math.abs(player.vy) > 1) {
    const nextPos = clampPositionWithCollisions(
      player.x + player.vx * clampedDt,
      player.y + player.vy * clampedDt,
    );
    player.x = nextPos.x;
    player.y = nextPos.y;
    player.facing = Math.atan2(player.vy, player.vx);
    player.walkCycle += clampedDt * 13;

    if (Math.random() < clampedDt * 11) {
      world.particles.push({
        x: player.x,
        y: player.y + 14,
        vx: (Math.random() - 0.5) * 14,
        vy: -6,
        life: 0,
        maxLife: 0.35,
        size: 3.2,
        color: "rgba(180, 168, 148, 0.28)",
        kind: "dust",
      });
    }
  } else {
    player.walkCycle = 0;
  }

  // Auto-pickup cable spool when walking over it!
  if (player.carrying === "none" && game.pickups.length > 0) {
    for (let i = game.pickups.length - 1; i >= 0; i -= 1) {
      const pk = game.pickups[i]!;
      if (Math.hypot(player.x - pk.x, player.y - pk.y) <= 44) {
        game.pickups.splice(i, 1);
        player.carrying = pk.kind;
        playSuccessSound();
        addFloatingCallout(world, player.x, player.y - 30, "Подобран кабель! Неси к опоре Б1–Б2!", "#fae0aa");
        break;
      }
    }
  }

  // Auto-pickup sword at workshop pedestal
  if (!world.swordPedestal.taken && Math.hypot(player.x - world.swordPedestal.x, player.y - world.swordPedestal.y) <= 48) {
    world.swordPedestal.taken = true;
    player.hasSword = true;
    playPickupSwordSound();
    addFloatingCallout(world, player.x, player.y - 36, "⚔️ ЭНЕРГО-МЕЧ ВЗЯТ! Жми [Пробел]!", "#ffe47c");
  }

  // Camera follow
  const targetCamX = Math.max(0, Math.min(WORLD_WIDTH - VIEW_WIDTH, player.x - VIEW_WIDTH / 2));
  const targetCamY = Math.max(0, Math.min(WORLD_HEIGHT - VIEW_HEIGHT, player.y - VIEW_HEIGHT / 2));
  const lerp = 1 - Math.exp(-8 * clampedDt);
  world.camera.x += (targetCamX - world.camera.x) * lerp;
  world.camera.y += (targetCamY - world.camera.y) * lerp;

  world.nearestTarget = findNearestInteractable(world);

  // NPCs
  for (const npc of world.npcs) {
    if (!npc.alive) {
      npc.walkCycle = 0;
      npc.hurtTimer = 0;
      continue;
    }
    if (npc.hurtTimer > 0) npc.hurtTimer = Math.max(0, npc.hurtTimer - clampedDt);

    npc.hunger = Math.max(15, npc.hunger - clampedDt * 1.4);
    npc.happiness = computeNpcHappiness(npc, game, world);

    if (npc.bubbleTimer > 0) {
      npc.bubbleTimer -= clampedDt;
      if (npc.bubbleTimer <= 0) npc.bubbleText = null;
    } else if (Math.random() < clampedDt * (world.bugs.length > 0 ? 0.85 : 0.24)) {
      npc.bubbleText = chooseNpcBubble(npc, game, world);
      npc.bubbleTimer = 2.4;
    }

    // Panic & flee from nearby bugs!
    let threatBug: BugEntity | null = null;
    let threatDist = 240;
    for (const bug of world.bugs) {
      const bd = Math.hypot(npc.x - bug.x, npc.y - bug.y);
      if (bd < threatDist) {
        threatDist = bd;
        threatBug = bug;
      }
    }
    if (threatBug) {
      const fx = npc.x - threatBug.x;
      const fy = npc.y - threatBug.y;
      const flen = Math.hypot(fx, fy) || 1;
      const fleePos = clampPositionWithCollisions(
        npc.x + (fx / flen) * npc.speed * 1.45 * clampedDt,
        npc.y + (fy / flen) * npc.speed * 1.45 * clampedDt,
        15,
      );
      npc.x = fleePos.x;
      npc.y = fleePos.y;
      npc.facing = Math.atan2(fy, fx);
      npc.walkCycle += clampedDt * 13;
      npc.activity = "freezing";
      continue;
    }

    if (npc.waitTimer > 0) {
      npc.waitTimer -= clampedDt;
      if (npc.waypointIndex === npc.canteenIndex) {
        npc.activity = "eating";
        npc.hunger = Math.min(100, npc.hunger + clampedDt * 25);
      } else if (npc.role === "resident" && game.state.assets.branchDamaged) {
        npc.activity = "freezing";
      } else {
        npc.activity = npc.carryItem === "crate" ? "hauling" : "working";
      }
      continue;
    }

    if (npc.hunger < 40 && npc.waypointIndex !== npc.canteenIndex) {
      npc.waypointIndex = npc.canteenIndex;
    }

    const wp = npc.waypoints[npc.waypointIndex]!;
    const tx = wp.x - npc.x;
    const ty = wp.y - npc.y;
    const dist = Math.hypot(tx, ty);
    if (dist < 6) {
      if (npc.waypointIndex === npc.canteenIndex) {
        npc.activity = "eating";
        npc.waitTimer = 2.2;
        npc.hunger = 100;
      } else {
        npc.waitTimer = 0.8 + Math.random() * 1.1;
      }
      npc.waypointIndex = (npc.waypointIndex + 1) % npc.waypoints.length;
      npc.walkCycle = 0;
    } else {
      const moodFactor = npc.happiness > 70 ? 1.05 : npc.happiness < 40 ? 0.78 : 0.95;
      npc.x += (tx / dist) * npc.speed * moodFactor * clampedDt;
      npc.y += (ty / dist) * npc.speed * moodFactor * clampedDt;
      npc.facing = Math.atan2(ty, tx);
      npc.walkCycle += clampedDt * 8.5;
      npc.activity = npc.carryItem === "crate" ? "hauling" : "working";
    }
  }

  // Bugs AI & combat
  if (game.phase === "playing" && !modalOpen && world.bugs.length > 0) {
    world.funeralDelayTimer = 0;
    const playerAlive = player.hp > 0;
    for (const bug of world.bugs) {
      if (bug.attackCooldown > 0) bug.attackCooldown = Math.max(0, bug.attackCooldown - clampedDt);
      if (bug.hurtTimer > 0) bug.hurtTimer = Math.max(0, bug.hurtTimer - clampedDt);

      let targetNpc: NpcEntity | null = null;
      let targetX = player.x;
      let targetY = player.y;
      let bestScore = playerAlive ? Math.hypot(player.x - bug.x, player.y - bug.y) * 1.18 : Infinity;

      for (const npc of world.npcs) {
        if (!npc.alive) continue;
        const d = Math.hypot(npc.x - bug.x, npc.y - bug.y);
        if (d < bestScore) {
          bestScore = d;
          targetNpc = npc;
          targetX = npc.x;
          targetY = npc.y;
        }
      }

      const dxB = targetX - bug.x;
      const dyB = targetY - bug.y;
      const distB = Math.hypot(dxB, dyB) || 1;
      const wobble = Math.sin(world.time * 7 + bug.legCycle) * 0.25;
      const moveAngle = Math.atan2(dyB, dxB) + wobble;
      const activeSpeed = playerAlive ? bug.speed : bug.speed * 2.15;

      if (distB > 24) {
        bug.vx = Math.cos(moveAngle) * activeSpeed;
        bug.vy = Math.sin(moveAngle) * activeSpeed;
        const moved = clampPositionWithCollisions(
          bug.x + bug.vx * clampedDt,
          bug.y + bug.vy * clampedDt,
          14,
        );
        bug.x = moved.x;
        bug.y = moved.y;
        bug.facing = Math.atan2(dyB, dxB);
        bug.legCycle += clampedDt * 18;
      }

      if (distB <= 33 && bug.attackCooldown <= 0) {
        bug.attackCooldown = playerAlive ? (bug.isBoss ? 0.85 : 1.05) : 0.45;
        const dmg = bug.isBoss ? 24 : 16;
        if (targetNpc) {
          targetNpc.hp = Math.max(0, targetNpc.hp - dmg);
          targetNpc.hurtTimer = 0.28;
          playScreamSound();
          addBloodSplatter(world, targetNpc.x, targetNpc.y, 10, "#d12626", "blood", true);
          targetNpc.bubbleText = targetNpc.hp > 0 ? "ААА! МЕНЯ ЖРУТ!" : null;
          targetNpc.bubbleTimer = 2.0;
          addFloatingCallout(world, targetNpc.x, targetNpc.y - 26, `-${dmg} HP`, "#ff5850");
          if (targetNpc.hp <= 0) {
            targetNpc.alive = false;
            targetNpc.happiness = 0;
            addBloodSplatter(world, targetNpc.x, targetNpc.y, 20, "#a81418", "blood", true);
            addFloatingCallout(world, targetNpc.x, targetNpc.y - 34, `☠ ${targetNpc.name} погиб(ла)!`, "#ff4640");
          }
        } else if (playerAlive) {
          const pDmg = bug.isBoss ? 18 : 11;
          player.hp = Math.max(0, player.hp - pDmg);
          player.hurtTimer = 0.25;
          playScreamSound();
          world.shakeTimer = Math.max(world.shakeTimer, 0.2);
          world.shakeIntensity = Math.max(world.shakeIntensity, 6);
          addBloodSplatter(world, player.x, player.y, 8, "#d12626", "blood", true);
          addFloatingCallout(world, player.x, player.y - 28, `-${pDmg} HP`, "#ff5850");
          if (player.hp <= 0) {
            addBloodSplatter(world, player.x, player.y, 22, "#a81418", "blood", true);
            addFloatingCallout(world, player.x, player.y - 36, "☠ Инженер пал!", "#ff4640");
          }
        }
      }
    }
  }

  // Trigger funeral cutscene:
  // 1) After all bugs are killed, if at least 1 villager died; OR
  // 2) After all characters died, including the main hero.
  if (game.phase === "playing" && !modalOpen) {
    const deadCount = world.npcs.filter((n) => !n.alive).length;
    const allNpcsDead = world.npcs.every((n) => !n.alive);

    if (player.hp <= 0) {
      world.playerDownTimer += clampedDt;
      if (allNpcsDead || world.bugs.length === 0 || world.playerDownTimer >= 8) {
        beginFuneralTransition(
          world,
          game,
          allNpcsDead
            ? "Все жители посёлка и главный инженер погибли."
            : "Инженер пал. Посёлок остался без защиты.",
        );
        onShiftEnded();
        return;
      }
    } else if (world.bugs.length === 0 && deadCount >= 1) {
      world.funeralDelayTimer += clampedDt;
      if (world.funeralDelayTimer >= 0.7) {
        beginFuneralTransition(world, game, "Жуки перебиты, но посёлок потерял людей.");
        onShiftEnded();
        return;
      }
    }
  }

  spawnWorldParticles(world, game, clampedDt);
  for (let i = world.particles.length - 1; i >= 0; i -= 1) {
    const p = world.particles[i]!;
    p.life += clampedDt;
    if (p.life >= p.maxLife) {
      world.particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * clampedDt;
    p.y += p.vy * clampedDt;
  }

  for (let i = world.explosions.length - 1; i >= 0; i -= 1) {
    const ex = world.explosions[i]!;
    ex.life += clampedDt;
    if (ex.life >= ex.maxLife) world.explosions.splice(i, 1);
  }

  for (let i = world.callouts.length - 1; i >= 0; i -= 1) {
    const c = world.callouts[i]!;
    c.life += clampedDt;
    c.y -= 18 * clampedDt;
    if (c.life >= c.maxLife) world.callouts.splice(i, 1);
  }
}
