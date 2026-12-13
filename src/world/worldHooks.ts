import type { WorldState } from "./types.ts";
import { BUILDING_ZONES } from "./villageLayout.ts";
import { SHIFT_DURATION_SECONDS, getLiveAllocation } from "../game/engine.ts";

export { SHIFT_DURATION_SECONDS, getLiveAllocation };

export function spawnBuildingHazardSafe(world: WorldState, zoneId: string, title: string): void {
  if (world.hazard) return;
  const zone = BUILDING_ZONES.find((z) => z.id === zoneId) ?? BUILDING_ZONES[0]!;
  world.hazard = {
    x: zone.x,
    y: zone.y,
    zoneId: zone.id,
    title,
    timer: 18,
    maxTimer: 18,
  };
  world.callouts.push({
    x: zone.x,
    y: zone.y - 50,
    text: `🔥 ${title}!`,
    color: "#ff9e7d",
    life: 0,
    maxLife: 2.2,
  });
}
