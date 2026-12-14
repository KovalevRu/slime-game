import { getActiveDieselLoad, getEffectiveEnergyBudget, type GameSession } from "../app/session.ts";
import { MISSION_CONFIG } from "../domain/mission.ts";
import { getEnergyCaps } from "../domain/model.ts";
import type { EnergyAllocation, UpgradeId } from "../domain/types.ts";
import type { WorldSnapshot } from "./types.ts";

export function buildWorldSnapshot(
  session: GameSession,
  craftProgress: number | null = null,
  placingUpgrade: UpgradeId | null = null,
  placedUpgrade: UpgradeId | null = null,
): WorldSnapshot {
  const dieselLoad = getActiveDieselLoad(session) ?? (Number(session.draftDieselX) || 0.45);
  const batteryMode: WorldSnapshot["batteryMode"] =
    session.batteryDelta > 0.01
      ? "charge"
      : session.batteryDelta < -0.01
        ? "discharge"
        : "reserve";

  const budget = getEffectiveEnergyBudget(session);
  const caps = getEnergyCaps(session.switches);
  const weights = MISSION_CONFIG.lagrange.weights;
  const lam = Math.max(0.25, session.draftLambda);

  const allocation: EnergyAllocation = session.allocation
    ? { ...session.allocation }
    : {
        residential: caps.residential > 0 ? Math.min(caps.residential, Math.max(0, weights[0] / lam - 1)) : 0,
        pump: caps.pump > 0 ? Math.min(caps.pump, Math.max(0, weights[1] / lam - 1)) : 0,
        workshop: caps.workshop > 0 ? Math.min(caps.workshop, Math.max(0, weights[2] / lam - 1)) : 0,
      };

  const sum = allocation.residential + allocation.pump + allocation.workshop;
  return {
    state: session.state,
    switches: session.switches,
    dieselLoad,
    batteryMode,
    pressureLambda: session.draftLambda,
    allocation,
    overloaded: sum > budget + 0.01,
    craftProgress,
    placingUpgrade,
    placedUpgrade,
  };
}
