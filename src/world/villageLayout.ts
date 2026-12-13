import type { BuildingZone, SwitchPole, Vec2 } from "./types.ts";

export const BUILDING_ZONES: readonly BuildingZone[] = [
  {
    id: "diesel",
    title: "Дизельная станция",
    subtitle: "Настройка турбины",
    x: 265,
    y: 255,
    w: 176,
    h: 118,
    station: "diesel",
    interactRadius: 132,
  },
  {
    id: "solar",
    title: "Солнечное поле",
    subtitle: "Панели и погода",
    x: 250,
    y: 575,
    w: 184,
    h: 112,
    station: "diesel",
    interactRadius: 132,
  },
  {
    id: "battery",
    title: "Аккумуляторная",
    subtitle: "Накопитель заряда",
    x: 285,
    y: 890,
    w: 164,
    h: 108,
    station: "diesel",
    interactRadius: 126,
  },
  {
    id: "canteen",
    title: "Полевая столовая",
    subtitle: "Еда и отдых людей",
    x: 665,
    y: 250,
    w: 166,
    h: 108,
    station: "lagrange",
    interactRadius: 126,
  },
  {
    id: "substation",
    title: "Подстанция",
    subtitle: "Распределение тока",
    x: 645,
    y: 575,
    w: 174,
    h: 126,
    station: "lagrange",
    interactRadius: 136,
  },
  {
    id: "residential",
    title: "Жилой квартал",
    subtitle: "Дома посёлка",
    x: 985,
    y: 255,
    w: 188,
    h: 122,
    station: "lagrange",
    interactRadius: 138,
  },
  {
    id: "pump",
    title: "Водонасосная",
    subtitle: "Речной водозабор",
    x: 1375,
    y: 590,
    w: 168,
    h: 118,
    station: "lagrange",
    interactRadius: 132,
  },
  {
    id: "workshop",
    title: "Мастерская",
    subtitle: "Выпуск кабеля и деталей",
    x: 925,
    y: 915,
    w: 184,
    h: 118,
    station: "simplex",
    interactRadius: 134,
  },
  {
    id: "blocks",
    title: "Жилые блоки Б1–Б2",
    subtitle: "Обесточенная окраина",
    x: 1365,
    y: 255,
    w: 184,
    h: 122,
    station: "dp",
    interactRadius: 136,
  },
  {
    id: "depot",
    title: "Склад и штаб",
    subtitle: "План ремонта и ресурсы",
    x: 1295,
    y: 915,
    w: 174,
    h: 116,
    station: "dp",
    interactRadius: 132,
  },
];

export const SWITCH_POLES: readonly SwitchPole[] = [
  { id: "residential", label: "Рубильник: Жилой квартал", x: 815, y: 410, interactRadius: 72 },
  { id: "pump", label: "Рубильник: Водонасосная", x: 1020, y: 585, interactRadius: 72 },
  { id: "workshop", label: "Рубильник: Мастерская", x: 785, y: 760, interactRadius: 72 },
  { id: "branch", label: "Опора: Ответвление Б1–Б2", x: 1175, y: 255, interactRadius: 76 },
];

export const CABLE_PATHS: readonly {
  id: string;
  points: readonly Vec2[];
  kind: "diesel" | "solar" | "battery" | "residential" | "pump" | "workshop" | "branch";
}[] = [
  {
    id: "c-diesel",
    kind: "diesel",
    points: [
      { x: 353, y: 255 },
      { x: 475, y: 255 },
      { x: 475, y: 545 },
      { x: 558, y: 545 },
    ],
  },
  {
    id: "c-solar",
    kind: "solar",
    points: [
      { x: 342, y: 575 },
      { x: 558, y: 575 },
    ],
  },
  {
    id: "c-battery",
    kind: "battery",
    points: [
      { x: 367, y: 890 },
      { x: 475, y: 890 },
      { x: 475, y: 605 },
      { x: 558, y: 605 },
    ],
  },
  {
    id: "c-res",
    kind: "residential",
    points: [
      { x: 732, y: 545 },
      { x: 815, y: 545 },
      { x: 815, y: 255 },
      { x: 891, y: 255 },
    ],
  },
  {
    id: "c-pump",
    kind: "pump",
    points: [
      { x: 732, y: 585 },
      { x: 1291, y: 585 },
    ],
  },
  {
    id: "c-work",
    kind: "workshop",
    points: [
      { x: 732, y: 615 },
      { x: 785, y: 615 },
      { x: 785, y: 915 },
      { x: 833, y: 915 },
    ],
  },
  {
    id: "c-branch",
    kind: "branch",
    points: [
      { x: 1079, y: 255 },
      { x: 1273, y: 255 },
    ],
  },
];

export const VILLAGE_ROADS: readonly (readonly Vec2[])[] = [
  // Main east-west avenue (canteen -> houses -> branch -> blocks)
  [{ x: 265, y: 375 }, { x: 665, y: 375 }, { x: 985, y: 375 }, { x: 1365, y: 375 }],
  // Central industrial road (solar -> substation -> pump -> river bridge)
  [{ x: 250, y: 695 }, { x: 645, y: 695 }, { x: 1180, y: 695 }, { x: 1445, y: 695 }],
  // South workshop road (battery -> workshop -> depot)
  [{ x: 285, y: 1020 }, { x: 925, y: 1020 }, { x: 1295, y: 1020 }],
  // North-south connectors
  [{ x: 485, y: 255 }, { x: 485, y: 1020 }],
  [{ x: 825, y: 375 }, { x: 825, y: 1020 }],
  [{ x: 1165, y: 375 }, { x: 1165, y: 1020 }],
];

export const TREES: readonly { x: number; y: number; r: number; kind: "pine" | "birch" }[] = [
  { x: 88, y: 110, r: 28, kind: "pine" },
  { x: 145, y: 155, r: 22, kind: "pine" },
  { x: 440, y: 115, r: 26, kind: "pine" },
  { x: 830, y: 105, r: 24, kind: "birch" },
  { x: 1180, y: 100, r: 28, kind: "pine" },
  { x: 1460, y: 110, r: 24, kind: "pine" },
  { x: 95, y: 420, r: 25, kind: "pine" },
  { x: 95, y: 740, r: 27, kind: "pine" },
  { x: 110, y: 1060, r: 30, kind: "pine" },
  { x: 580, y: 1095, r: 24, kind: "birch" },
  { x: 750, y: 1110, r: 26, kind: "pine" },
  { x: 1105, y: 1110, r: 25, kind: "pine" },
  { x: 1440, y: 1085, r: 26, kind: "birch" },
  { x: 1030, y: 485, r: 22, kind: "birch" },
  { x: 560, y: 805, r: 23, kind: "pine" },
];

export const PUDDLES: readonly { x: number; y: number; rx: number; ry: number }[] = [
  { x: 540, y: 390, rx: 32, ry: 14 },
  { x: 1080, y: 368, rx: 28, ry: 12 },
  { x: 750, y: 702, rx: 34, ry: 13 },
  { x: 1180, y: 690, rx: 26, ry: 11 },
];

export const STREETLAMPS: readonly Vec2[] = [
  { x: 485, y: 350 },
  { x: 825, y: 350 },
  { x: 1165, y: 350 },
  { x: 645, y: 672 },
  { x: 985, y: 672 },
  { x: 925, y: 995 },
];
