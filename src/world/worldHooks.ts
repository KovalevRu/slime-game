import {
  getActiveDieselLoad,
  getEffectiveEnergyBudget,
  getSessionConfig,
  type GameSession,
} from "../app/session.ts";
import { getSolarEnergy } from "../domain/model.ts";
import type { EnergyAllocation, UpgradeId } from "../domain/types.ts";
import type { WorldSnapshot } from "./types.ts";

export function buildWorldSnapshot(
  session: GameSession,
  craftProgress: number | null = null,
  placingUpgrade: UpgradeId | null = null,
  placedUpgrade: UpgradeId | null = null,
): WorldSnapshot {
  const cfg = getSessionConfig(session);
  const dieselLoad = getActiveDieselLoad(session) ?? 0;
  const solarEnergy = getSolarEnergy(session.state, cfg);
  const batteryMode: WorldSnapshot["batteryMode"] =
    session.batteryDelta > 0.01
      ? "charge"
      : session.batteryDelta < -0.01
        ? "discharge"
        : "reserve";

  const budget = getEffectiveEnergyBudget(session);
  const allocation: EnergyAllocation = session.allocation
    ? { ...session.allocation }
    : { residential: 0, pump: 0, workshop: 0 };

  const sum = allocation.residential + allocation.pump + allocation.workshop;
  return {
    state: session.state,
    switches: session.switches,
    dieselLoad,
    solarEnergy,
    batteryMode,
    pressureLambda: 1,
    allocation,
    overloaded: sum > budget + 0.01,
    craftProgress,
    placingUpgrade,
    placedUpgrade,
  };
}
