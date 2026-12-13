import {
  createBrokenLinesSession,
  createProductionSimplexProblem,
  dieselCost,
  getSimplexSolution,
  solveGridDpToEnd,
  solveLagrangeToEnd,
  solveSimplexToEnd,
  submitBrokenLinesSample,
  type BrokenLinesSession,
  type DpResult,
} from "../algorithms/index.ts";
import { MISSION_CONFIG, createInitialGridState, getShiftEvent } from "../domain/mission.ts";
import {
  getBatteryRateLimit,
  getDieselInterval,
  getEnergyCaps,
  getMissionStatus,
  getSolarEnergy,
} from "../domain/model.ts";
import type {
  EnergyAllocation,
  GridState,
  LineSwitchId,
  LineSwitchSet,
  ProductionPlan,
  RecoveryAction,
} from "../domain/types.ts";

export const SHIFT_DURATION_SECONDS = 90;

export type BatteryMode = "discharge" | "reserve" | "charge";
export type CraftFocus = "optimal" | "cable-heavy" | "parts-heavy";

export interface CraftJob {
  cable: number;
  parts: number;
  progress: number; // 0..1
  duration: number; // seconds
}

export interface WorldPickup {
  id: string;
  kind: "cable" | "soup";
  x: number;
  y: number;
  label: string;
}

export interface LiveShiftLog {
  shiftNumber: number;
  dieselLoad: number;
  waterEnd: number;
  fuelEnd: number;
  comfortEnd: number;
  branchRepaired: boolean;
  upgradeTaken: RecoveryAction;
}

export interface LiveGame {
  phase: "start" | "playing" | "intermission" | "won" | "lost" | "funeral_fade" | "funeral" | "next_chapter";
  lossReason: string | null;
  shiftTimeLeft: number;
  state: GridState; // Snapshot of start-of-shift or committed values
  // Live continuous resources during active shift
  liveFuel: number;
  liveWater: number;
  liveBattery: number;
  liveComfort: number;
  liveMetal: number;
  liveComponents: number;
  liveCable: number;
  liveParts: number;

  // Player-controlled equipment
  dieselLoad: number;
  dieselSession: BrokenLinesSession;
  dieselHeat: number; // 0..100 (rises if resonance wear is high!)
  batteryMode: BatteryMode;
  switches: LineSwitchSet;
  pressureLambda: number; // Lagrange shadow valve (auto-balances connected lines)
  manualBypass: EnergyAllocation | null; // Optional manual override
  overloadTimer: number; // 0..4.5s before substation blows!

  // Workshop live crafting (Simplex shadow)
  craftFocus: CraftFocus;
  craftJob: CraftJob | null;
  pickups: WorldPickup[];

  // Field repair progress on broken pole B1-B2
  spliceProgress: number; // 0..1 when splicing with cable in hand

  // Storm atmosphere
  lightningAlpha: number;
  nextLightningIn: number;

  // Night DP forecast (between shifts)
  dpForecast: DpResult<GridState, RecoveryAction>;
  selectedNightOrder: RecoveryAction;
  history: LiveShiftLog[];
}

export function createLiveGame(): LiveGame {
  const initial = createInitialGridState();
  const interval = getDieselInterval(initial);
  const dieselSession = createBrokenLinesSession(interval.minimum, interval.maximum, MISSION_CONFIG.diesel);
  const startLoad = 0.45;
  const solar = getSolarEnergy(initial);
  const startBudget = 2 + 8 * startLoad + solar;
  const caps = getEnergyCaps(initial.assets.switches);
  const lag = solveLagrangeToEnd(startBudget, MISSION_CONFIG.lagrange.weights, [
    caps.residential,
    caps.pump,
    caps.workshop,
  ]);

  return {
    phase: "start",
    lossReason: null,
    shiftTimeLeft: SHIFT_DURATION_SECONDS,
    state: initial,
    liveFuel: initial.fuel,
    liveWater: initial.water,
    liveBattery: initial.batteryCharge,
    liveComfort: initial.comfort,
    liveMetal: initial.metal,
    liveComponents: initial.components,
    liveCable: initial.cable,
    liveParts: initial.parts,
    dieselLoad: startLoad,
    dieselSession,
    dieselHeat: 12,
    batteryMode: "reserve",
    switches: { ...initial.assets.switches },
    pressureLambda: Number(lag.lambda.toFixed(2)),
    manualBypass: null,
    overloadTimer: 0,
    craftFocus: "optimal",
    craftJob: null,
    pickups: [],
    spliceProgress: 0,
    lightningAlpha: 0,
    nextLightningIn: 9,
    dpForecast: solveGridDpToEnd(initial),
    selectedNightOrder: "repair",
    history: [],
  };
}

export function getLivePowerSupply(game: LiveGame): {
  dieselPower: number;
  solarPower: number;
  batteryPower: number;
  totalSupply: number;
} {
  const dieselPower = game.liveFuel > 0.01 ? 2 + 8 * game.dieselLoad : 0;
  const solarPower = getSolarEnergy(game.state);
  const rate = getBatteryRateLimit(game.state);
  let batteryPower = 0;
  if (game.batteryMode === "discharge" && game.liveBattery > 0.01) {
    batteryPower = rate;
  } else if (game.batteryMode === "charge" && game.liveBattery < game.state.batteryCapacity - 0.01) {
    batteryPower = -rate;
  }
  return {
    dieselPower,
    solarPower,
    batteryPower,
    totalSupply: Math.max(0, dieselPower + solarPower + batteryPower),
  };
}

export function getLiveAllocation(game: LiveGame): {
  allocation: EnergyAllocation;
  totalDemand: number;
  totalSupply: number;
  overloaded: boolean;
} {
  const { totalSupply } = getLivePowerSupply(game);
  const caps = getEnergyCaps(game.switches);
  let alloc: EnergyAllocation;

  if (game.manualBypass) {
    alloc = {
      residential: Math.min(caps.residential, Math.max(0, game.manualBypass.residential)),
      pump: Math.min(caps.pump, Math.max(0, game.manualBypass.pump)),
      workshop: Math.min(caps.workshop, Math.max(0, game.manualBypass.workshop)),
    };
  } else {
    const lam = Math.max(0.25, game.pressureLambda);
    alloc = {
      residential: caps.residential > 0 ? Math.min(caps.residential, Math.max(0, 5 / lam - 1)) : 0,
      pump: caps.pump > 0 ? Math.min(caps.pump, Math.max(0, 4 / lam - 1)) : 0,
      workshop: caps.workshop > 0 ? Math.min(caps.workshop, Math.max(0, 3 / lam - 1)) : 0,
    };
  }

  const totalDemand = alloc.residential + alloc.pump + alloc.workshop;
  return {
    allocation: alloc,
    totalDemand,
    totalSupply,
    overloaded: totalDemand > totalSupply + 0.08,
  };
}

export function getOptimalCraftBatch(game: LiveGame): ProductionPlan {
  const { allocation } = getLiveAllocation(game);
  const workshopEnergy = game.switches.workshop ? allocation.workshop : 0;
  const pseudoState: GridState = {
    ...game.state,
    metal: game.liveMetal,
    components: game.liveComponents,
  };
  const solved = solveSimplexToEnd(createProductionSimplexProblem(pseudoState, workshopEnergy));
  const sol = getSimplexSolution(solved);
  const c = Math.floor((sol?.originalVariables[0] ?? 0) * 100) / 100;
  const p = Math.floor((sol?.originalVariables[1] ?? 0) * 100) / 100;
  if (game.craftFocus === "cable-heavy") {
    const maxC = Math.min(1, workshopEnergy, game.liveMetal / 2, game.liveComponents);
    return { cable: Math.floor(maxC * 100) / 100, parts: 0 };
  }
  if (game.craftFocus === "parts-heavy") {
    const maxP = Math.min(workshopEnergy, game.liveMetal, game.liveComponents / 2);
    return { cable: 0, parts: Math.floor(maxP * 100) / 100 };
  }
  return { cable: c, parts: p };
}

export function probeLiveDiesel(game: LiveGame, x: number): { wear: number; converged: boolean } {
  const interval = getDieselInterval({ ...game.state, fuel: game.liveFuel });
  const clamped = Math.max(interval.minimum, Math.min(interval.maximum, Math.round(x * 1000) / 1000));
  game.dieselLoad = clamped;
  const wear = dieselCost(clamped);

  if (
    clamped > interval.minimum + 1e-4 &&
    clamped < interval.maximum - 1e-4 &&
    game.dieselSession.status === "running" &&
    !game.dieselSession.samples.some((s) => Math.abs(s.x - clamped) <= 0.005)
  ) {
    const res = submitBrokenLinesSample(game.dieselSession, clamped, wear, MISSION_CONFIG.diesel, 0.01);
    if (res.accepted) {
      game.dieselSession = res.session;
    }
  }
  return { wear, converged: game.dieselSession.status === "converged" };
}

export function toggleLiveSwitch(game: LiveGame, id: LineSwitchId): { ok: boolean; reason?: string } {
  if (id === "branch" && game.state.assets.branchDamaged) {
    return { ok: false, reason: "Опора Б1–Б2 оборвана! Сначала принеси сюда кабель из мастерской." };
  }
  game.switches[id] = !game.switches[id];
  return { ok: true };
}

export function startLiveCraft(game: LiveGame): { ok: boolean; reason?: string } {
  if (game.craftJob) return { ok: false, reason: "Станки уже работают!" };
  if (!game.switches.workshop) return { ok: false, reason: "Включи линию Мастерской на столбе или подстанции!" };
  const batch = getOptimalCraftBatch(game);
  if (batch.cable + batch.parts < 0.05) {
    return { ok: false, reason: "Не хватает энергии цеха или сырья (металл/чипы)!" };
  }
  // Deduct metal & components upfront for the crafting job
  const metalCost = 2 * batch.cable + batch.parts;
  const compCost = batch.cable + 2 * batch.parts;
  game.liveMetal = Math.max(0, game.liveMetal - metalCost);
  game.liveComponents = Math.max(0, game.liveComponents - compCost);
  game.craftJob = {
    cable: batch.cable,
    parts: batch.parts,
    progress: 0,
    duration: 4.5,
  };
  return { ok: true };
}

export function buildEndOfShiftSnapshot(game: LiveGame): GridState {
  const { allocation } = getLiveAllocation(game);
  const branchPowered =
    !game.state.assets.branchDamaged &&
    game.switches.branch &&
    game.switches.residential &&
    allocation.residential >= 3;
  const nextComfort = branchPowered
    ? Math.min(5, game.state.comfort + 1)
    : Math.max(0, game.state.comfort - 1);

  return {
    completedShifts: game.state.completedShifts + 1,
    fuel: Math.max(0, game.liveFuel),
    water: Math.max(0, game.liveWater),
    metal: Math.max(0, game.liveMetal),
    components: Math.max(0, game.liveComponents),
    cable: Math.max(0, game.liveCable),
    parts: Math.max(0, game.liveParts),
    batteryCharge: Math.max(0, Math.min(game.state.batteryCapacity, game.liveBattery)),
    batteryCapacity: game.state.batteryCapacity,
    comfort: nextComfort,
    resilienceScore: game.state.resilienceScore,
    assets: {
      ...game.state.assets,
      switches: { ...game.switches },
    },
  };
}

export function canAffordUpgrade(game: LiveGame, action: RecoveryAction): boolean {
  if (!action) return true;
  if (action === "repair" && !game.state.assets.branchDamaged) return false;
  if (action === "inverter" && game.state.assets.inverterUpgraded) return false;
  if (action === "battery" && game.state.assets.batteryExpanded) return false;
  const def = MISSION_CONFIG.upgrades[action];
  return game.liveCable + 1e-4 >= def.cableCost && game.liveParts + 1e-4 >= def.partsCost;
}

export function finishShiftAndApplyUpgrade(game: LiveGame, upgrade: RecoveryAction): void {
  const next = buildEndOfShiftSnapshot(game);
  if (upgrade && canAffordUpgrade(game, upgrade)) {
    const def = MISSION_CONFIG.upgrades[upgrade];
    next.cable = Math.max(0, next.cable - def.cableCost);
    next.parts = Math.max(0, next.parts - def.partsCost);
    next.resilienceScore += def.reward;
    if (upgrade === "repair") next.assets.branchDamaged = false;
    if (upgrade === "inverter") next.assets.inverterUpgraded = true;
    if (upgrade === "battery") {
      next.assets.batteryExpanded = true;
      next.batteryCapacity += def.batteryCapacityBonus;
    }
  }

  game.history.push({
    shiftNumber: next.completedShifts,
    dieselLoad: game.dieselLoad,
    waterEnd: next.water,
    fuelEnd: next.fuel,
    comfortEnd: next.comfort,
    branchRepaired: !next.assets.branchDamaged,
    upgradeTaken: upgrade,
  });

  const status = getMissionStatus(next);
  game.state = next;
  game.liveFuel = next.fuel;
  game.liveWater = next.water;
  game.liveBattery = next.batteryCharge;
  game.liveComfort = next.comfort;
  game.liveMetal = next.metal;
  game.liveComponents = next.components;
  game.liveCable = next.cable;
  game.liveParts = next.parts;
  game.switches = { ...next.assets.switches };
  game.craftJob = null;
  game.pickups = [];

  if (status.kind === "won") {
    game.phase = "won";
    return;
  }
  if (status.kind === "lost") {
    game.phase = "lost";
    const map: Record<string, string> = {
      "water-depleted": "В посёлке кончилась вода.",
      "water-below-target": `Запас воды (${next.water.toFixed(2)}) ниже порога 1,5.`,
      "comfort-too-low": "Люди замёрзли — комфорт упал ниже минимума.",
      "comfort-below-target": `Комфорт (${next.comfort}) ниже цели 3.`,
      "fuel-depleted": "Топливо для дизеля полностью иссякло.",
      "diesel-infeasible": "Не хватает топлива для запуска дизеля на 2-ю смену.",
      "branch-still-damaged": "Оборванная линия к домам Б1–Б2 так и не починена.",
      "branch-disconnected": "Ответвление починено, но рубильник забыли включить во 2-й смене!",
    };
    game.lossReason = (status.reason && map[status.reason]) || "Сеть не выдержала бурю.";
    return;
  }

  // Start Shift 2!
  const event = getShiftEvent(next.completedShifts);
  game.phase = "playing";
  game.shiftTimeLeft = SHIFT_DURATION_SECONDS;
  const int2 = getDieselInterval(next);
  game.dieselLoad = Math.min(int2.maximum, 0.45);
  game.dieselSession = createBrokenLinesSession(int2.minimum, int2.maximum, MISSION_CONFIG.diesel);
  game.dieselHeat = 15;
  game.batteryMode = "reserve";
  const budget2 = 2 + 8 * game.dieselLoad + event.solarBase + (next.assets.inverterUpgraded ? 0.5 : 0);
  const caps2 = getEnergyCaps(game.switches);
  const lag2 = solveLagrangeToEnd(budget2, MISSION_CONFIG.lagrange.weights, [
    caps2.residential,
    caps2.pump,
    caps2.workshop,
  ]);
  game.pressureLambda = Number(lag2.lambda.toFixed(2));
  game.manualBypass = null;
  game.overloadTimer = 0;
  game.dpForecast = solveGridDpToEnd(next);
  game.selectedNightOrder = game.dpForecast.policy[0]?.action ?? null;
}
