import { createEnduranceConfig, ENDURANCE_MILESTONE, MISSION_CONFIG } from "./mission.ts";
import { cloneGridState } from "./model.ts";
import type { GridState, MissionConfig } from "./types.ts";

export interface EnvironmentModifier {
  id: string;
  tag: string;
  title: string;
  description: string;
  zoneId: string;
  consumerLabels?: readonly [string, string, string];
  lagrangeWeights?: readonly [number, number, number];
  lagrangeCaps?: readonly [number, number, number];
  solarDelta?: number;
  waterDemandDelta?: number;
  dieselMaxLoad?: number;
  productionCableMax?: number;
  fuelShockDelta?: number;
  waterShockDelta?: number;
}

export interface WaveManagerState {
  sessionWave: EnvironmentModifier;
  surgeEvent: EnvironmentModifier | null;
  surgeTriggered: boolean;
  surgeChecked: boolean;
  consumerLabels: readonly [string, string, string];
  effectiveConfig: MissionConfig;
  activeNotes: readonly string[];
}

export const INITIAL_WAVES: readonly EnvironmentModifier[] = [
  {
    id: "medbay-triage",
    tag: "МЕДОТСЕК · ПРИОРИТЕТ",
    title: "Экстренный приём в медотсеке",
    description:
      "В жилой зоне развёрнут медотсек: приоритет домов вырос (w_r = 6), облачность режет солнце (−0,3), канал цеха сужен до 2,4, расход воды +0,2.",
    zoneId: "residential",
    consumerLabels: ["Дома и медотсек", "Водонасосная", "Цех"],
    lagrangeWeights: [6, 5, 4],
    lagrangeCaps: [5, 4, 2.4],
    solarDelta: -0.3,
    waterDemandDelta: 0.2,
  },
  {
    id: "pipe-rupture",
    tag: "ПРОРЫВ ТРУБЫ · ВОДА",
    title: "Прорыв магистрали водозабора",
    description:
      "Утечка подняла расход воды (+0,5 за смену): система жизнеобеспечения требует приоритета насосной (w_p = 7), канал жилья просел до 4,2.",
    zoneId: "pump",
    consumerLabels: ["Жилой квартал", "Водонасосная (СРОЧНО)", "Цех"],
    lagrangeWeights: [5, 7, 4],
    lagrangeCaps: [4.2, 4, 2.5],
    waterDemandDelta: 0.5,
    solarDelta: -0.2,
  },
  {
    id: "diesel-throttle",
    tag: "ОХЛАЖДЕНИЕ · ДЕФИЦИТ",
    title: "Ограничение контура охлаждения дизеля",
    description:
      "Дизель ограничен по нагрузке до x_max = 0,82, солнечное поле даёт −0,35. Мощности впритык — перераспределите доли под дефицит.",
    zoneId: "diesel",
    consumerLabels: ["Жилой квартал", "Водонасосная", "Цех"],
    lagrangeWeights: [6, 5, 4],
    lagrangeCaps: [4.5, 3.6, 2.4],
    dieselMaxLoad: 0.82,
    solarDelta: -0.35,
  },
  {
    id: "storm-front",
    tag: "ШТОРМОВОЙ ФРОНТ",
    title: "Плотная грозовая облачность",
    description:
      "Стандартные веса [5, 4, 3] при падении солнечной генерации (−0,25) и повышенном расходе воды (+0,25).",
    zoneId: "solar",
    consumerLabels: ["Жилой квартал", "Водонасосная", "Цех"],
    lagrangeWeights: [5, 4, 3],
    lagrangeCaps: [5, 4, 2.8],
    solarDelta: -0.25,
    waterDemandDelta: 0.25,
  },
];

export const SHIFT2_CRISIS_WAVES: readonly EnvironmentModifier[] = [
  {
    id: "deep-freeze-deficit",
    tag: "КРИЗИС · ЖЁСТКИЙ ДЕФИЦИТ",
    title: "Резкий заморозок и отказ солнечной секции",
    description:
      "Солнечная генерация упала (−0,25), приоритет жизнеобеспечения жилья и воды вырос [8, 7, 1]. Мощности не хватит на цех — пожертвуйте им ради тепла и воды!",
    zoneId: "substation",
    consumerLabels: ["Дома и медотсек", "Водонасосная", "Цех (резерв)"],
    lagrangeWeights: [8, 7, 1],
    lagrangeCaps: [4.5, 3.6, 1.5],
    solarDelta: -0.25,
    waterDemandDelta: 0.35,
  },
  {
    id: "water-scarcity-s2",
    tag: "КРИЗИС · ДЕФИЦИТ ВОДЫ",
    title: "Перемерзание водозабора",
    description:
      "Потребление воды подскочило (+0,65), приоритет насоса w_p = 8, цех снижен до w_w = 1 и канала 1,5. Откажитесь от нагрузки цеха ради воды.",
    zoneId: "pump",
    consumerLabels: ["Жилой квартал", "Насос жизнеобеспечения", "Цех (вторичный)"],
    lagrangeWeights: [6, 8, 1],
    lagrangeCaps: [4.2, 4.0, 1.5],
    waterDemandDelta: 0.65,
    solarDelta: -0.15,
  },
  {
    id: "channel-collapse-s2",
    tag: "АВАРИЯ КАНАЛОВ",
    title: "Обледенение кабельной эстакады",
    description:
      "Пропускная способность каналов упала [3.8, 3.2, 1.8], нагрузка дизеля ограничена до 0,80, приоритеты [7, 6, 2].",
    zoneId: "residential",
    consumerLabels: ["Жилой квартал", "Водонасосная", "Цех"],
    lagrangeWeights: [7, 6, 2],
    lagrangeCaps: [3.8, 3.2, 1.8],
    dieselMaxLoad: 0.8,
  },
];

export const SURGE_POOL: readonly EnvironmentModifier[] = [
  {
    id: "surge-medbay",
    tag: "СМЕНА ПРИОРИТЕТА",
    title: "Срочный сигнал из медотсека!",
    description:
      "Приоритет жилого сектора и медотсека вырос на лету (w_r = 7), расход воды +0,20.",
    zoneId: "residential",
    consumerLabels: ["Дома + Медотсек (СРОЧНО)", "Водонасосная", "Цех"],
    lagrangeWeights: [7, 5, 4],
    waterDemandDelta: 0.2,
  },
  {
    id: "surge-pump-priority",
    tag: "СКАЧОК ВОДОПОТРЕБЛЕНИЯ",
    title: "Аварийный сброс давления в системе воды!",
    description:
      "Потребление воды резко выросло (+0,35 за смену), приоритет насосной поднят до w_p = 7, канал цеха ограничен до 2,2.",
    zoneId: "pump",
    consumerLabels: ["Жилой квартал", "Водонасосная (ПРИОРИТЕТ)", "Цех"],
    lagrangeWeights: [5, 7, 4],
    lagrangeCaps: [4.5, 4.0, 2.2],
    waterDemandDelta: 0.35,
  },
  {
    id: "surge-solar-drop",
    tag: "ПОЛОМКА ИСТОЧНИКА",
    title: "Град выбил часть солнечных панелей!",
    description:
      "Солнечная генерация просела на −0,35, канал жилья урезан до 4,0. Пересчитайте бюджет E и распределение!",
    zoneId: "solar",
    solarDelta: -0.35,
    lagrangeCaps: [4.0, 3.6, 2.5],
  },
  {
    id: "surge-scarcity",
    tag: "КРИЗИС ДЕФИЦИТА",
    title: "Перекос шины — жёсткий дефицит мощности!",
    description:
      "Канал цеха урезан до 2,0, солнце −0,20, веса смещены [6, 5, 3]. Урежьте второстепенные расходы или разрядите батарею!",
    zoneId: "substation",
    consumerLabels: ["Жилой квартал", "Водонасосная", "Цех (ограничен)"],
    lagrangeWeights: [6, 5, 3],
    lagrangeCaps: [4.2, 3.5, 2.0],
    solarDelta: -0.2,
  },
];

const RECOVERY_WAVE: EnvironmentModifier = {
  id: "clear-weather",
  tag: "ОКНО ВОССТАНОВЛЕНИЯ",
  title: "Короткое прояснение",
  description: "Погода позволяет пополнить резервы, запустить цех и заняться ремонтом.",
  zoneId: "solar",
};

const DRY_WAVE: EnvironmentModifier = {
  ...INITIAL_WAVES[1]!,
  id: "low-water-intake",
  title: "Обмеление водозабора",
  description: "Расход воды вырос на 0,35, приоритет насоса повышен до 7.",
  waterDemandDelta: 0.35,
};

function seededIndex(seed: number, shiftIndex: number, count: number): number {
  let value = seed ^ Math.imul(shiftIndex + 1, 0x9e3779b9);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  return ((value ^ (value >>> 16)) >>> 0) % count;
}

function getEnduranceWave(seed: number, shiftIndex: number): EnvironmentModifier {
  const opening = [
    RECOVERY_WAVE, INITIAL_WAVES[0]!,
    INITIAL_WAVES[2]!, INITIAL_WAVES[3]!, SHIFT2_CRISIS_WAVES[2]!, SHIFT2_CRISIS_WAVES[0]!,
    DRY_WAVE, DRY_WAVE, SHIFT2_CRISIS_WAVES[1]!, DRY_WAVE,
  ];
  if (shiftIndex < ENDURANCE_MILESTONE) return opening[shiftIndex]!;
  const pools = [
    [RECOVERY_WAVE],
    [INITIAL_WAVES[2]!, SHIFT2_CRISIS_WAVES[0]!, SHIFT2_CRISIS_WAVES[2]!],
    [DRY_WAVE, SHIFT2_CRISIS_WAVES[1]!],
    [INITIAL_WAVES[3]!, DRY_WAVE, SHIFT2_CRISIS_WAVES[0]!],
  ];
  const pool = pools[(shiftIndex - ENDURANCE_MILESTONE) % pools.length]!;
  return pool[seededIndex(seed, shiftIndex, pool.length)]!;
}

export function isSurgeScheduled(config: MissionConfig): boolean {
  if (!config.endurance) return true;
  const { shiftIndex } = config.endurance;
  return shiftIndex >= 3 && shiftIndex % 2 === 1;
}

export function getEnduranceShiftConfig(seed: number, shiftIndex: number): MissionConfig {
  const base = createEnduranceConfig(seed, shiftIndex);
  return applyModifiersToConfig(base, [getEnduranceWave(seed, shiftIndex)]).config;
}

export function pickInitialWave(excludeWaveId?: string): EnvironmentModifier {
  const pool = excludeWaveId
    ? INITIAL_WAVES.filter((w) => w.id !== excludeWaveId)
    : INITIAL_WAVES;
  const list = pool.length > 0 ? pool : INITIAL_WAVES;
  const idx = Math.floor(Math.random() * list.length);
  return list[idx]!;
}

export function pickShiftWave(shiftIndex: number, excludeIds: readonly string[] = []): EnvironmentModifier {
  const source = shiftIndex === 0 ? INITIAL_WAVES : SHIFT2_CRISIS_WAVES;
  const filtered = source.filter((w) => !excludeIds.includes(w.id));
  const list = filtered.length > 0 ? filtered : source;
  const idx = Math.floor(Math.random() * list.length);
  return list[idx]!;
}

export function applyModifiersToConfig(
  baseConfig: MissionConfig,
  modifiers: readonly EnvironmentModifier[],
): {
  config: MissionConfig;
  consumerLabels: readonly [string, string, string];
  activeNotes: string[];
} {
  let weights: readonly [number, number, number] = [...baseConfig.lagrange.weights] as [number, number, number];
  let caps: readonly [number, number, number] = [...baseConfig.lagrange.caps] as [number, number, number];
  let maxLoad = baseConfig.diesel.maxLoad;
  let cableMax = baseConfig.production.cableMax;
  let consumerLabels: readonly [string, string, string] = ["Жилой квартал", "Водонасосная", "Цех"];
  let solarSumDelta = 0;
  let waterSumDelta = 0;
  const activeNotes: string[] = [];

  for (const mod of modifiers) {
    if (mod.lagrangeWeights) weights = [...mod.lagrangeWeights] as [number, number, number];
    if (mod.lagrangeCaps) {
      caps = [
        Math.min(caps[0], mod.lagrangeCaps[0]),
        Math.min(caps[1], mod.lagrangeCaps[1]),
        Math.min(caps[2], mod.lagrangeCaps[2]),
      ];
    }
    if (mod.dieselMaxLoad !== undefined) maxLoad = Math.min(maxLoad, mod.dieselMaxLoad);
    if (mod.productionCableMax !== undefined) cableMax = Math.min(cableMax, mod.productionCableMax);
    if (mod.consumerLabels) consumerLabels = [...mod.consumerLabels] as [string, string, string];
    if (mod.solarDelta !== undefined) solarSumDelta += mod.solarDelta;
    if (mod.waterDemandDelta !== undefined) waterSumDelta += mod.waterDemandDelta;
    activeNotes.push(`${mod.title}: ${mod.description}`);
  }

  const events = baseConfig.events.map((ev) => baseConfig.endurance && ev.shiftNumber !== baseConfig.endurance.shiftIndex + 1 ? ev : ({
    ...ev,
    solarBase: Math.max(0.25, Math.round((ev.solarBase + solarSumDelta) * 100) / 100),
    waterDemand: Math.max(0.8, Math.round((ev.waterDemand + waterSumDelta) * 100) / 100),
  }));

  const config: MissionConfig = {
    ...baseConfig,
    events,
    diesel: {
      ...baseConfig.diesel,
      maxLoad,
    },
    lagrange: {
      ...baseConfig.lagrange,
      weights,
      caps,
    },
    production: {
      ...baseConfig.production,
      cableMax,
    },
  };

  return { config, consumerLabels, activeNotes };
}

export function createWaveManagerState(
  shiftIndex: number,
  previousWaveId?: string,
  baseConfig: MissionConfig = MISSION_CONFIG,
): WaveManagerState {
  const sessionWave = baseConfig.endurance
    ? getEnduranceWave(baseConfig.endurance.seed, shiftIndex)
    : shiftIndex === 0
      ? pickInitialWave(previousWaveId)
      : pickShiftWave(shiftIndex, previousWaveId ? [previousWaveId] : []);
  const applied = applyModifiersToConfig(baseConfig, [sessionWave]);
  return {
    sessionWave,
    surgeEvent: null,
    surgeTriggered: false,
    surgeChecked: false,
    consumerLabels: applied.consumerLabels,
    effectiveConfig: applied.config,
    activeNotes: applied.activeNotes,
  };
}

export function tryPickSolvableSurge(
  state: GridState,
  waveState: WaveManagerState,
  isFeasible: (candidateState: GridState, candidateConfig: MissionConfig) => boolean,
  baseConfig: MissionConfig = MISSION_CONFIG,
): { nextState: GridState; nextWaveState: WaveManagerState } | null {
  if (waveState.surgeChecked || !isSurgeScheduled(baseConfig)) return null;

  const first = baseConfig.endurance
    ? seededIndex(baseConfig.endurance.seed ^ 0x51ed270b, baseConfig.endurance.shiftIndex, SURGE_POOL.length)
    : Math.floor(Math.random() * SURGE_POOL.length);
  const shuffled = [...SURGE_POOL.slice(first), ...SURGE_POOL.slice(0, first)];
  for (const surge of shuffled) {
    const candidateState = cloneGridState(state);
    if (surge.fuelShockDelta) {
      candidateState.fuel = Math.max(0, candidateState.fuel + surge.fuelShockDelta);
    }
    if (surge.waterShockDelta) {
      candidateState.water = Math.max(0, candidateState.water + surge.waterShockDelta);
    }
    const applied = applyModifiersToConfig(baseConfig, [waveState.sessionWave, surge]);
    if (isFeasible(candidateState, applied.config)) {
      return {
        nextState: candidateState,
        nextWaveState: {
          ...waveState,
          surgeEvent: surge,
          surgeTriggered: true,
          surgeChecked: true,
          consumerLabels: applied.consumerLabels,
          effectiveConfig: applied.config,
          activeNotes: applied.activeNotes,
        },
      };
    }
  }
  return null;
}
