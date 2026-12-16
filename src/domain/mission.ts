import type { GridState, MissionConfig, MissionProfileId, ShiftEvent } from "./types.ts";

export const FIELD_REPAIR_COST = {
  cable: 0.3,
  parts: 0.3,
} as const;

export const MISSION_CONFIG: MissionConfig = {
  id: "after-storm",
  name: "После шторма (2 смены)",
  subtitle: "Быстрый базовый сценарий прототипа: 2 смены и восстановление линии Б1–Б2.",
  totalShifts: 2,
  initialState: {
    completedShifts: 0,
    fuel: 1.4,
    water: 3,
    metal: 6,
    components: 6,
    cable: 0,
    parts: 0,
    batteryCharge: 0.5,
    batteryCapacity: 1.5,
    comfort: 5,
    resilienceScore: 0,
    assets: {
      branchDamaged: true,
      inverterUpgraded: false,
      batteryExpanded: false,
      greenhouseBuilt: false,
      purifierBuilt: false,
      dieselDamaged: false,
      batteryDamaged: false,
      pumpDamaged: false,
      workshopDamaged: false,
      residentialDamaged: false,
      substationDamaged: false,
      switches: {
        residential: true,
        branch: false,
        pump: true,
        workshop: true,
      },
    },
    casualties: [],
  },
  events: [
    {
      shiftNumber: 1,
      title: "Смена 1 · После шторма",
      weatherLabel: "Переменная облачность (солнце 1,5)",
      description:
        "Шторм оборвал ответвление к двум жилым блокам. Солнечная генерация даёт 1,5. Батарею можно держать в резерве или использовать до ±0,5.",
      solarBase: 1.5,
      waterDemand: 1.5,
    },
    {
      shiftNumber: 2,
      title: "Смена 2 · Затяжная пасмурная погода",
      weatherLabel: "Плотная облачность (солнце 0,5)",
      description:
        "Солнечная выработка падает до 0,5. Оцените остаток топлива, подключите восстановленные линии и удержите воду и комфорт до конца смены.",
      solarBase: 0.5,
      waterDemand: 1.5,
    },
  ],
  diesel: {
    baseEnergy: 2,
    energyPerLoad: 8,
    baseFuelCost: 0.2,
    fuelPerLoad: 0.8,
    maxLoad: 1,
    costQuadraticCenter: 0.7,
    costLinearCoefficient: 0.4,
    costWaveAmplitude: 0.03,
    costWaveFrequency: 6 * Math.PI,
    lipschitzBound: 1.2,
    minLipschitzBound: 1.2,
    searchTolerance: 0.05,
    maxSearchIterations: 20,
  },
  battery: {
    baseRateLimit: 0.5,
    expandedRateLimit: 0.8,
    expandedCapacityBonus: 1.0,
  },
  lagrange: {
    weights: [5, 4, 3],
    caps: [5, 4, 3],
    comfortMinResidentialEnergy: 3,
  },
  water: {
    pumpYieldPerEnergy: 0.6,
    villageConsumption: 1.5,
    minimumVictory: 1.5,
  },
  comfort: {
    maximum: 5,
    minimumOngoing: 2,
    minimumVictory: 3,
    gainWhenPowered: 1,
    lossWhenDisrupted: 1,
  },
  production: {
    cableObjectiveWeight: 5,
    partsObjectiveWeight: 4,
    cableMax: 1,
    metalPerCable: 2,
    metalPerPart: 1,
    componentsPerCable: 1,
    componentsPerPart: 2,
  },
  availableUpgrades: ["repair", "inverter", "battery"],
  upgrades: {
    repair: {
      id: "repair",
      name: "Ремонт ответвления",
      description: "Восстанавливает повреждённое ответвление к двум жилым блокам для включения в следующей смене.",
      cableCost: 1,
      partsCost: 0.5,
      reward: 4,
      solarBonus: 0,
      batteryCapacityBonus: 0,
      waterBonus: 0,
      pumpYieldBonus: 0,
      workshopCapBonus: 0,
      cableMaxBonus: 0,
    },
    inverter: {
      id: "inverter",
      name: "Улучшение инвертора",
      description: "Повышает отдачу солнечных панелей на +0,5 в следующей смене.",
      cableCost: 0.5,
      partsCost: 0.5,
      reward: 2,
      solarBonus: 0.5,
      batteryCapacityBonus: 0,
      waterBonus: 0,
      pumpYieldBonus: 0,
      workshopCapBonus: 0,
      cableMaxBonus: 0,
    },
    battery: {
      id: "battery",
      name: "Расширение батареи",
      description: "Увеличивает ёмкость накопителя на +1,0 и пропускную способность за смену до 0,8.",
      cableCost: 0.5,
      partsCost: 0.7,
      reward: 1,
      solarBonus: 0,
      batteryCapacityBonus: 1.0,
      waterBonus: 0,
      pumpYieldBonus: 0,
      workshopCapBonus: 0,
      cableMaxBonus: 0,
    },
    greenhouse: {
      id: "greenhouse",
      name: "Автономная теплица",
      description: "Даёт +0,35 воды за счёт рециркуляции, повышает потолок цеха на +0,6 и выпуск кабеля на +0,3.",
      cableCost: 0.6,
      partsCost: 0.5,
      reward: 3,
      solarBonus: 0,
      batteryCapacityBonus: 0,
      waterBonus: 0.35,
      pumpYieldBonus: 0,
      workshopCapBonus: 0.6,
      cableMaxBonus: 0.3,
    },
    purifier: {
      id: "purifier",
      name: "Водоочиститель",
      description: "Даёт +0,45 чистой воды за смену и поднимает КПД водонасосной станции (+0,25 воды за кВт).",
      cableCost: 0.5,
      partsCost: 0.8,
      reward: 3,
      solarBonus: 0,
      batteryCapacityBonus: 0,
      waterBonus: 0.45,
      pumpYieldBonus: 0.25,
      workshopCapBonus: 0,
      cableMaxBonus: 0,
    },
  },
  numericTolerance: 1e-7,
} as const satisfies MissionConfig;

const CAMPAIGN_4_CONFIG: MissionConfig = {
  ...MISSION_CONFIG,
  id: "campaign-4",
  name: "Затяжной циклон (4 смены)",
  subtitle: "Полная кампания на 4 смены с развитием теплицы, водоочистителя и нарастающим холодом.",
  totalShifts: 4,
  initialState: {
    ...MISSION_CONFIG.initialState,
    fuel: 2.8,
    water: 3.2,
    metal: 10,
    components: 10,
    batteryCharge: 0.6,
  },
  events: [
    {
      shiftNumber: 1,
      title: "Смена 1 · После шторма",
      weatherLabel: "Переменная облачность (солнце 1,6)",
      description:
        "Горизонт на 4 смены: восстановите линию Б1–Б2 и заложите инфраструктуру под похолодание.",
      solarBase: 1.6,
      waterDemand: 1.5,
    },
    {
      shiftNumber: 2,
      title: "Смена 2 · Сгущение циклона",
      weatherLabel: "Плотная облачность (солнце 0,9)",
      description:
        "Солнечная выработка снижается до 0,9, спрос на воду растёт. Оптимально строить инвертор, теплицу или водоочиститель.",
      solarBase: 0.9,
      waterDemand: 1.6,
    },
    {
      shiftNumber: 3,
      title: "Смена 3 · Арктический шквал",
      weatherLabel: "Снежный заряд (солнце 0,6)",
      description:
        "Холодный фронт: солнце всего 0,6, расход воды 1,8. Включайте построенные модули и берегите топливо на финал.",
      solarBase: 0.6,
      waterDemand: 1.8,
    },
    {
      shiftNumber: 4,
      title: "Смена 4 · Пик шторма",
      weatherLabel: "Глубокая мгла (солнце 0,5)",
      description:
        "Финальная смена циклона: солнце падает до 0,5, расход воды 1,9. Удержите воду ≥ 1,5, комфорт ≥ 3 и питание Б1–Б2.",
      solarBase: 0.5,
      waterDemand: 1.9,
    },
  ],
  availableUpgrades: ["repair", "inverter", "battery", "greenhouse", "purifier"],
};

const DROUGHT_4_CONFIG: MissionConfig = {
  ...MISSION_CONFIG,
  id: "drought-4",
  name: "Водный кризис (4 смены)",
  subtitle: "Сухой профиль с высоким расходом воды — критически важны Водоочиститель и Теплица.",
  totalShifts: 4,
  initialState: {
    ...MISSION_CONFIG.initialState,
    fuel: 3.1,
    water: 3.5,
    metal: 10,
    components: 10,
    batteryCharge: 0.8,
  },
  events: [
    {
      shiftNumber: 1,
      title: "Смена 1 · Суховей",
      weatherLabel: "Ясно, сухо (солнце 1,8 · вода −1,6)",
      description:
        "Солнца много (1,8), но пересыхание увеличивает испарение воды (1,6 за смену).",
      solarBase: 1.8,
      waterDemand: 1.6,
    },
    {
      shiftNumber: 2,
      title: "Смена 2 · Пыльная буря",
      weatherLabel: "Пылевая завеса (солнце 1,2 · вода −1,7)",
      description:
        "Пыль режет солнечное поле до 1,2 и поднимает базовый расход воды до 1,7.",
      solarBase: 1.2,
      waterDemand: 1.7,
    },
    {
      shiftNumber: 3,
      title: "Смена 3 · Мелководье",
      weatherLabel: "Засуха (солнце 1,0 · вода −1,8)",
      description:
        "Водозабор на грани (расход 1,8). Без Водоочистителя или высокого приоритета насосной не удержать баланс.",
      solarBase: 1.0,
      waterDemand: 1.8,
    },
    {
      shiftNumber: 4,
      title: "Смена 4 · Финал засухи",
      weatherLabel: "Сухая мгла (солнце 0,9 · вода −1,9)",
      description:
        "Максимальный базовый расход воды 1,9. Продержитесь финальную смену и сохраните освещение в жилых блоках.",
      solarBase: 0.9,
      waterDemand: 1.9,
    },
  ],
  availableUpgrades: ["repair", "inverter", "battery", "greenhouse", "purifier"],
};

export const DEFAULT_PROFILE_ID: MissionProfileId = "endurance";
export const ENDURANCE_MILESTONE = 10;
export const ENDURANCE_FORECAST_LENGTH = 3;

const ENDURANCE_CONFIG: MissionConfig = {
  ...CAMPAIGN_4_CONFIG,
  id: "endurance",
  name: "На выносливость",
  totalShifts: null,
  endurance: { seed: 0, shiftIndex: 0 },
  events: [],
  water: { ...CAMPAIGN_4_CONFIG.water, storageCapacity: 5 },
};

const MISSION_PROFILES: Record<MissionProfileId, MissionConfig> = {
  endurance: ENDURANCE_CONFIG,
  "campaign-4": CAMPAIGN_4_CONFIG,
  "drought-4": DROUGHT_4_CONFIG,
  "after-storm": MISSION_CONFIG,
};

export function getMissionProfile(profileId: MissionProfileId = DEFAULT_PROFILE_ID): MissionConfig {
  return MISSION_PROFILES[profileId];
}

export function getEnduranceStage(shiftIndex: number): string {
  if (shiftIndex < 2) return "После шторма";
  if (shiftIndex < 6) return "Затяжной циклон";
  if (shiftIndex < ENDURANCE_MILESTONE) return "Водный кризис";
  return "Выносливость";
}

function getEnduranceShiftEvent(shiftIndex: number): ShiftEvent {
  const shiftNumber = shiftIndex + 1;
  const title = getEnduranceStage(shiftIndex);
  if (shiftIndex < 2) {
    const event = CAMPAIGN_4_CONFIG.events[shiftIndex]!;
    return {
      ...event,
      title,
      description: shiftIndex === 0
        ? "Восстановите линию Б1–Б2 и оставьте резерв на циклон."
        : "Подключите восстановленное ответвление. Следующая смена принесёт похолодание.",
    };
  }
  if (shiftIndex < 6) {
    const event = CAMPAIGN_4_CONFIG.events[shiftIndex - 2]!;
    return { ...event, shiftNumber, title, description: "Берегите топливо и заряд батареи. Направьте энергию туда, где дефицит опаснее." };
  }
  if (shiftIndex < ENDURANCE_MILESTONE) {
    const event = DROUGHT_4_CONFIG.events[shiftIndex - 6]!;
    return {
      ...event,
      shiftNumber,
      title,
      waterDemand: event.waterDemand + 0.35,
      description: "Удерживайте запас воды. Повышайте отдачу насосной или стройте объекты рециркуляции.",
    };
  }
  const conditions = [
    { weatherLabel: "Окно восстановления", solarBase: 1.65, waterDemand: 1.55, description: "Пополните резервы и восстановите повреждённые узлы." },
    { weatherLabel: "Возвращение циклона", solarBase: 0.65, waterDemand: 1.8, description: "Проверьте, достаточно ли энергии для жилья и насоса." },
    { weatherLabel: "Падение уровня водозабора", solarBase: 1.2, waterDemand: 2.25, description: "Выделите насосной больше энергии или используйте накопленную воду." },
    { weatherLabel: "Пыльная буря", solarBase: 0.55, waterDemand: 2.45, description: "Поддержите и воду, и тепло при низкой солнечной выработке." },
  ];
  const lateShift = shiftIndex - ENDURANCE_MILESTONE;
  const weather = conditions[lateShift % conditions.length]!;
  const addedDemand = lateShift % conditions.length === 0 ? 0 : Math.min(0.35, Math.floor(lateShift / conditions.length) * 0.05);
  return { ...weather, waterDemand: weather.waterDemand + addedDemand, shiftNumber, title };
}

export function createEnduranceConfig(seed: number, shiftIndex: number): MissionConfig {
  return {
    ...ENDURANCE_CONFIG,
    endurance: { seed, shiftIndex },
    events: Array.from({ length: ENDURANCE_FORECAST_LENGTH }, (_, offset) => getEnduranceShiftEvent(shiftIndex + offset)),
  };
}

export function getEnduranceDelivery(shiftNumber: number) {
  return shiftNumber >= 3 && shiftNumber % 2 === 1
    ? { fuel: 1.28, metal: 3, components: 3 }
    : null;
}

export function createInitialGridState(config: MissionConfig = MISSION_CONFIG): GridState {
  return {
    ...config.initialState,
    assets: {
      ...config.initialState.assets,
      switches: { ...config.initialState.assets.switches },
    },
    casualties: [...config.initialState.casualties],
  };
}

export function getShiftEvent(shiftIndex: number, config: MissionConfig = MISSION_CONFIG): ShiftEvent {
  if (config.endurance) {
    return config.events.find((event) => event.shiftNumber === shiftIndex + 1) ?? getEnduranceShiftEvent(shiftIndex);
  }
  return (
    config.events[shiftIndex] ??
    config.events[config.events.length - 1] ?? {
      shiftNumber: shiftIndex + 1,
      title: `Смена ${shiftIndex + 1}`,
      weatherLabel: "Штатный режим",
      description: "Плановая смена работы автономной сети.",
      solarBase: 0.5,
      waterDemand: config.water.villageConsumption,
    }
  );
}
