import type { StationId } from "../app/session.ts";
import type { EnergyAllocation, GridState, LineSwitchId, LineSwitchSet, UpgradeId } from "../domain/types.ts";

export const WORLD_WIDTH = 1800;
export const WORLD_HEIGHT = 1200;
export const VIEW_WIDTH = 1280;
export const VIEW_HEIGHT = 740;
export const OVERVIEW_ZOOM = Math.min(VIEW_WIDTH / WORLD_WIDTH, VIEW_HEIGHT / WORLD_HEIGHT);
export const MIN_CAMERA_ZOOM = OVERVIEW_ZOOM;
export const MAX_CAMERA_ZOOM = 1.4;

export interface Vec2 {
  x: number;
  y: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  overview: boolean;
}

export interface BuildingZone {
  id: string;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  w: number;
  h: number;
  station: StationId | null;
}

export interface SwitchPole {
  id: LineSwitchId;
  label: string;
  x: number;
  y: number;
}

export interface BuildSlot {
  id: UpgradeId;
  title: string;
  shortLabel: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cablePoints: readonly Vec2[];
  npcVisitPoint: Vec2;
}

export type NpcRole = "resident" | "worker" | "waterCarrier" | "cook";
export type NpcActivity = "working" | "resting" | "hauling" | "chilling";

export interface NpcEntity {
  id: string;
  name: string;
  jobTitle: string;
  role: NpcRole;
  activity: NpcActivity;
  happiness: number;
  alive: boolean;
  causeOfDeath: string | null;
  x: number;
  y: number;
  waypoints: readonly Vec2[];
  restIndex: number;
  waypointIndex: number;
  waitTimer: number;
  speed: number;
  facing: number;
  walkCycle: number;
  color: string;
  hatColor: string;
  hairColor: string;
  carryItem: "none" | "crate" | "bucket" | "wrench";
  bubbleText: string | null;
  bubbleTimer: number;
  rumor: string;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: "smoke" | "spark" | "water" | "rain" | "steam" | "ripple" | "fire";
}

export interface FloatingCallout {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface InputState {
  keys: Set<string>;
}

export interface WorldSnapshot {
  state: GridState;
  switches: LineSwitchSet;
  dieselLoad: number;
  solarEnergy?: number;
  batteryMode: "charge" | "discharge" | "reserve";
  pressureLambda: number;
  allocation: EnergyAllocation;
  overloaded: boolean;
  craftProgress: number | null;
  placingUpgrade: UpgradeId | null;
  placedUpgrade: UpgradeId | null;
}

export type FaultKind = "overheat" | "fire" | "short" | "blackout" | "broken";

export interface WorldState {
  time: number;
  shiftClock: number;
  camera: CameraState;
  npcs: NpcEntity[];
  particles: Particle[];
  callouts: FloatingCallout[];
  faultZones: Partial<Record<string, FaultKind>>;
  screenShake: number;
  blackout: boolean;
  selectedNpcId: string | null;
  hoveredZoneId: string | null;
  hoveredPoleId: LineSwitchId | null;
  hoveredSlotId: UpgradeId | null;
  lightningAlpha: number;
  nextLightningIn: number;
}
