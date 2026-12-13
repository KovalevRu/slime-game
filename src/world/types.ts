import type { StationId } from "../app/session.ts";
import type { LineSwitchId } from "../domain/types.ts";

export const WORLD_WIDTH = 1800;
export const WORLD_HEIGHT = 1200;
export const VIEW_WIDTH = 1280;
export const VIEW_HEIGHT = 740;

export interface Vec2 {
  x: number;
  y: number;
}

export interface BuildingZone {
  id: string;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  w: number;
  h: number;
  station: StationId;
  interactRadius: number;
}

export interface SwitchPole {
  id: LineSwitchId;
  label: string;
  x: number;
  y: number;
  interactRadius: number;
}

export interface PlayerEntity {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  walkCycle: number;
  target: Vec2 | null;
  carrying: "none" | "soup" | "cable";
  hp: number;
  maxHp: number;
  hasSword: boolean;
  slashTimer: number;
  slashCooldown: number;
  slashAngle: number;
  hurtTimer: number;
}

export type NpcRole = "resident" | "worker" | "waterCarrier" | "cook";
export type NpcActivity = "working" | "eating" | "hauling" | "resting" | "freezing";

export interface NpcEntity {
  id: string;
  name: string;
  jobTitle: string;
  role: NpcRole;
  activity: NpcActivity;
  hp: number;
  maxHp: number;
  alive: boolean;
  hurtTimer: number;
  hunger: number;
  happiness: number;
  x: number;
  y: number;
  waypoints: readonly Vec2[];
  canteenIndex: number;
  workIndex: number;
  waypointIndex: number;
  waitTimer: number;
  speed: number;
  facing: number;
  walkCycle: number;
  color: string;
  hatColor: string;
  hairColor: string;
  carryItem: "none" | "crate" | "bucket" | "soup" | "wrench";
  bubbleText: string | null;
  bubbleTimer: number;
  rumor: string;
}

export interface BugEntity {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  speed: number;
  facing: number;
  legCycle: number;
  attackCooldown: number;
  hurtTimer: number;
  isBoss: boolean;
}

export interface BloodDecal {
  x: number;
  y: number;
  radius: number;
  color: string;
}

export interface GraveSite {
  x: number;
  y: number;
  name: string;
  role: string;
  isHero: boolean;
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
  kind: "smoke" | "spark" | "water" | "rain" | "dust" | "fire" | "steam" | "ripple" | "blood" | "ichor";
}

export interface ExplosionEffect {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  maxRadius: number;
  kind: "spark" | "blast";
  label: string;
}

export interface ScorchDecal {
  x: number;
  y: number;
  radius: number;
}

export interface FloatingCallout {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface WorldHazard {
  x: number;
  y: number;
  zoneId: string;
  title: string;
  timer: number;
  maxTimer: number;
}

export type InteractTarget =
  | { kind: "hazard"; hazard: WorldHazard }
  | { kind: "building"; zone: BuildingZone }
  | { kind: "switch"; pole: SwitchPole }
  | { kind: "npc"; npc: NpcEntity };

export interface InputState {
  keys: Set<string>;
}

export interface WorldState {
  time: number;
  shiftClock: number;
  camera: Vec2;
  player: PlayerEntity;
  npcs: NpcEntity[];
  bugs: BugEntity[];
  swordPedestal: { x: number; y: number; taken: boolean };
  particles: Particle[];
  explosions: ExplosionEffect[];
  scorchDecals: ScorchDecal[];
  bloodDecals: BloodDecal[];
  callouts: FloatingCallout[];
  hazard: WorldHazard | null;
  hazardCooldown: number;
  shakeTimer: number;
  shakeIntensity: number;
  nearestTarget: InteractTarget | null;
  selectedNpcId: string | null;
  canteenFedShift: boolean;
  branchSpliced: boolean;
  bugsKilled: number;
  graves: GraveSite[];
  funeralTimer: number;
  funeralDelayTimer: number;
  playerDownTimer: number;
}
