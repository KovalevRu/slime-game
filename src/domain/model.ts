import { getEnduranceDelivery, MISSION_CONFIG, getShiftEvent } from "./mission.ts";
import type {
  DieselInterval,
  EnergyAllocation,
  GridState,
  LineSwitchSet,
  MissionConfig,
  MissionEndReason,
  MissionStatus,
  RepairableAssetKey,
} from "./types.ts";

export function getBatteryRateLimit(state: GridState, config: MissionConfig = MISSION_CONFIG): number {
  return state.assets.batteryExpanded ? config.battery.expandedRateLimit : config.battery.baseRateLimit;
}

export function getBatteryDeltaBounds(
  state: GridState,
  config: MissionConfig = MISSION_CONFIG,
): { minDelta: number; maxDelta: number } {
  const limit = getBatteryRateLimit(state, config);
  const maxDischarge = Math.min(limit, Math.max(0, state.batteryCharge));
  const maxCharge = Math.min(limit, Math.max(0, state.batteryCapacity - state.batteryCharge));
  return {
    minDelta: -maxDischarge,
    maxDelta: maxCharge,
  };
}

export function getSolarEnergy(state: GridState, config: MissionConfig = MISSION_CONFIG): number {
  const event = getShiftEvent(state.completedShifts, config);
  const bonus = state.assets.inverterUpgraded ? config.upgrades.inverter.solarBonus : 0;
  return event.solarBase + bonus;
}

export function getDieselInterval(
  state: GridState,
  config: MissionConfig = MISSION_CONFIG,
): DieselInterval {
  const { baseFuelCost, fuelPerLoad, maxLoad } = config.diesel;
  const minimum = 0;
  const fuelBound = (state.fuel - baseFuelCost) / fuelPerLoad;
  const maximum = Math.min(maxLoad, fuelBound);
  return {
    minimum,
    maximum: Number.isFinite(maximum) ? Math.max(0, maximum) : 0,
    feasible: fuelBound >= minimum - config.numericTolerance,
  };
}

export function getEnergyCaps(
  switches: LineSwitchSet,
  config: MissionConfig = MISSION_CONFIG,
  state?: GridState,
): EnergyAllocation {
  const [resCap, pumpCap, baseWorkshopCap] = config.lagrange.caps;
  const workshopBonus = state?.assets.greenhouseBuilt ? config.upgrades.greenhouse.workshopCapBonus : 0;
  return {
    residential: switches.residential ? resCap : 0,
    pump: switches.pump ? pumpCap : 0,
    workshop: switches.workshop ? baseWorkshopCap + workshopBonus : 0,
  };
}

export function getCableMaxLimit(state: GridState, config: MissionConfig = MISSION_CONFIG): number {
  return config.production.cableMax + (state.assets.greenhouseBuilt ? config.upgrades.greenhouse.cableMaxBonus : 0);
}

export function getEffectivePumpYield(state: GridState, config: MissionConfig = MISSION_CONFIG): number {
  return config.water.pumpYieldPerEnergy + (state.assets.purifierBuilt ? config.upgrades.purifier.pumpYieldBonus : 0);
}

export function getPassiveWaterBonus(state: GridState, config: MissionConfig = MISSION_CONFIG): number {
  return (
    (state.assets.greenhouseBuilt ? config.upgrades.greenhouse.waterBonus : 0) +
    (state.assets.purifierBuilt ? config.upgrades.purifier.waterBonus : 0)
  );
}

function getSurvivalFailure(state: GridState, config: MissionConfig): MissionEndReason | null {
  const tol = config.numericTolerance;
  if (state.casualties.length > 0) return "resident-fatalities";
  if (state.assets.dieselDamaged) return "diesel-destroyed";
  if (state.water <= tol) return "water-depleted";
  if (state.fuel < -tol) return "fuel-depleted";
  if (state.comfort < config.comfort.minimumOngoing) return "comfort-too-low";
  return null;
}

export function getMissionStatus(
  state: GridState,
  config: MissionConfig = MISSION_CONFIG,
): MissionStatus {
  const tol = config.numericTolerance;
  const failure = getSurvivalFailure(state, config);
  if (failure) return { kind: "lost", reason: failure };

  if (config.totalShifts !== null && state.completedShifts >= config.totalShifts) {
    if (state.assets.branchDamaged) return { kind: "lost", reason: "branch-still-damaged" };
    if (!state.assets.switches.branch || !state.assets.switches.residential) {
      return { kind: "lost", reason: "branch-disconnected" };
    }
    if (state.water + tol < config.water.minimumVictory) return { kind: "lost", reason: "water-below-target" };
    if (state.comfort < config.comfort.minimumVictory) return { kind: "lost", reason: "comfort-below-target" };
    return { kind: "won", reason: "mission-succeeded" };
  }

  if (!getDieselInterval(state, config).feasible) {
    return { kind: "lost", reason: "diesel-infeasible" };
  }

  return { kind: "ongoing", reason: null };
}

export function applyNextShiftDelivery(state: GridState, config: MissionConfig): GridState {
  const delivery = config.endurance && getEnduranceDelivery(state.completedShifts + 1);
  if (!delivery || getSurvivalFailure(state, config)) return state;
  return {
    ...state,
    fuel: state.fuel + Math.min(delivery.fuel, Math.max(0, 3.2 - state.fuel)),
    metal: state.metal + Math.min(delivery.metal, Math.max(0, 10 - state.metal)),
    components: state.components + Math.min(delivery.components, Math.max(0, 10 - state.components)),
  };
}

export function cloneGridState(state: GridState): GridState {
  return {
    ...state,
    assets: {
      ...state.assets,
      switches: { ...state.assets.switches },
    },
    casualties: state.casualties.map((c) => ({ ...c })),
  };
}

export function getStateKey(state: GridState): string {
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  return [
    state.completedShifts,
    round(state.fuel),
    round(state.water),
    round(state.metal),
    round(state.components),
    round(state.cable),
    round(state.parts),
    round(state.batteryCharge),
    round(state.batteryCapacity),
    state.comfort,
    state.resilienceScore,
    Number(state.assets.branchDamaged),
    Number(state.assets.inverterUpgraded),
    Number(state.assets.batteryExpanded),
    Number(state.assets.greenhouseBuilt),
    Number(state.assets.purifierBuilt),
    Number(state.assets.dieselDamaged),
    Number(state.assets.batteryDamaged),
    Number(state.assets.pumpDamaged),
    Number(state.assets.workshopDamaged),
    Number(state.assets.residentialDamaged),
    Number(state.assets.substationDamaged),
    Number(state.assets.switches.residential),
    Number(state.assets.switches.branch),
    Number(state.assets.switches.pump),
    Number(state.assets.switches.workshop),
    state.casualties.length,
  ].join("|");
}

export const REPAIRABLE_ASSET_LABELS: Record<RepairableAssetKey, string> = {
  residentialDamaged: "Трансформатор жилья",
  pumpDamaged: "Насосная станция",
  workshopDamaged: "Станки цеха",
  batteryDamaged: "Аккумуляторная батарея",
  substationDamaged: "Шина подстанции",
};

export function getDamagedAssetKeys(state: GridState): RepairableAssetKey[] {
  const order: RepairableAssetKey[] = [
    "substationDamaged",
    "residentialDamaged",
    "pumpDamaged",
    "workshopDamaged",
    "batteryDamaged",
  ];
  return order.filter((key) => state.assets[key]);
}
