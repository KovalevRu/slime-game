import { MISSION_CONFIG } from "./mission.ts";
import type {
  BuildingId,
  BuildingSet,
  ColonyState,
  MissionConfig,
  MissionStatus,
  ReactorInterval,
} from "./types.ts";

export function countBuiltBuildings(buildings: BuildingSet): number {
  return Object.values(buildings).filter(Boolean).length;
}

export function getMinimumEnergy(state: ColonyState, config: MissionConfig = MISSION_CONFIG): number {
  const buildingLoad = (Object.keys(config.buildings) as BuildingId[]).reduce(
    (total, buildingId) =>
      total + (state.buildings[buildingId] ? config.buildings[buildingId].minimumPowerLoad : 0),
    0,
  );

  return config.reactor.baseEnergy + buildingLoad;
}

export function getReactorInterval(
  state: ColonyState,
  config: MissionConfig = MISSION_CONFIG,
): ReactorInterval {
  const { baseEnergy, energyPerReactorUnit, maxReactorUnit } = config.reactor;
  const minimum = Math.max(0, (getMinimumEnergy(state, config) - baseEnergy) / energyPerReactorUnit);
  const maximum = Math.min(maxReactorUnit, state.resources.fuel);

  return { minimum, maximum, feasible: minimum <= maximum + config.numericTolerance };
}

export function getMissionStatus(
  state: ColonyState,
  config: MissionConfig = MISSION_CONFIG,
): MissionStatus {
  if (state.resources.food < 0) return { kind: "lost", reason: "food-depleted" };
  if (state.resources.fuel < 0) return { kind: "lost", reason: "fuel-depleted" };
  if (state.stability < config.stability.minimum) return { kind: "lost", reason: "stability-too-low" };

  if (state.completedCycles >= config.totalCycles) {
    return state.developmentPoints >= config.minimumVictoryDevelopment
      ? { kind: "won", reason: "development-target-reached" }
      : { kind: "lost", reason: "development-target-missed" };
  }

  if (!getReactorInterval(state, config).feasible) {
    return { kind: "lost", reason: "reactor-infeasible" };
  }

  return { kind: "ongoing", reason: null };
}

export function cloneColonyState(state: ColonyState): ColonyState {
  return {
    ...state,
    resources: { ...state.resources },
    buildings: { ...state.buildings },
  };
}

export function getStateKey(state: ColonyState): string {
  const buildingIds: readonly BuildingId[] = ["greenhouse", "waterPurifier", "drill", "workshop"];

  return [
    state.completedCycles,
    state.resources.food,
    state.resources.water,
    state.resources.ore,
    state.resources.kits,
    state.resources.fuel,
    state.residents,
    state.stability,
    ...buildingIds.map((id) => Number(state.buildings[id])),
    state.developmentPoints,
  ].join("|");
}
