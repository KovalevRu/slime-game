import { MISSION_CONFIG, getShiftEvent } from "./mission.ts";
import type {
  DieselInterval,
  EnergyAllocation,
  GridState,
  LineSwitchSet,
  MissionConfig,
  MissionStatus,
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
): EnergyAllocation {
  const [resCap, pumpCap, workshopCap] = config.lagrange.caps;
  return {
    residential: switches.residential ? resCap : 0,
    pump: switches.pump ? pumpCap : 0,
    workshop: switches.workshop ? workshopCap : 0,
  };
}

export function getMissionStatus(
  state: GridState,
  config: MissionConfig = MISSION_CONFIG,
): MissionStatus {
  const tol = config.numericTolerance;
  if (state.water <= tol) return { kind: "lost", reason: "water-depleted" };
  if (state.fuel < -tol) return { kind: "lost", reason: "fuel-depleted" };
  if (state.comfort < config.comfort.minimumOngoing) return { kind: "lost", reason: "comfort-too-low" };

  if (state.completedShifts >= config.totalShifts) {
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

export function cloneGridState(state: GridState): GridState {
  return {
    ...state,
    assets: {
      ...state.assets,
      switches: { ...state.assets.switches },
    },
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
    Number(state.assets.switches.residential),
    Number(state.assets.switches.branch),
    Number(state.assets.switches.pump),
    Number(state.assets.switches.workshop),
  ].join("|");
}
