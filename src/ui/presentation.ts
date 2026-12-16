import { optimalShiftOperations, solveBrokenLinesToEnd, solveGridDpToEnd, solveLagrangeToEnd, solveProductionPlanToEnd } from "../algorithms/index.ts";
import { getEnduranceShiftConfig } from "../domain/events.ts";
import { createInitialGridState } from "../domain/mission.ts";
import { getEnergyCaps, getSolarEnergy } from "../domain/model.ts";
import { simulateShiftExecution } from "../transitions/shift.ts";

export const TOTAL_PRESENTATION_SLIDES = 11;

export interface PresentationDemoState {
  dieselX: number;
  batteryDelta: number;
  branchSwitchOn: boolean;
  resPower: number;
  pumpPower: number;
  workPower: number;
}

export const DEFAULT_PRES_DEMO: PresentationDemoState = {
  dieselX: 0.48,
  batteryDelta: 0,
  branchSwitchOn: false,
  resPower: 3.1,
  pumpPower: 2.3,
  workPower: 1.7,
};

function safe(v: string): string {
  return v.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

function fmt(v: number, digits = 2): string {
  return v.toFixed(digits).replace(".", ",");
}

interface TeamPerson {
  name: string;
  role: string;
  desc?: string;
  avatarSrc?: string;
  avatarPos?: string;
  initials: string;
  accent: string;
}

const MENTORS: readonly TeamPerson[] = [
  {
    name: "Савенок Илья",
    role: "Куратор игры",
    avatarSrc: "./avatars/kurator.jpg",
    avatarPos: "50% 24%",
    initials: "СИ",
    accent: "linear-gradient(135deg, #688e54, #2e4225)",
  },
  {
    name: "Алиса Микрюкова",
    role: "Преподаватель практики · поток 1.4",
    initials: "АМ",
    accent: "linear-gradient(135deg, #d87a58, #7b3727)",
  },
];

const DEVELOPERS: readonly TeamPerson[] = [
  {
    name: "Руслан Ковалёв Бабекович",
    role: "Разработчик · K3342, поток 1.4",
    desc: "Архитектура симулятора, реализация солверов и ручного режима, физика аварий и система оценки порога выживания.",
    avatarSrc: "./avatars/ruslan.jpg",
    avatarPos: "50% 35%",
    initials: "РК",
    accent: "linear-gradient(135deg, #e2a743, #825418)",
  },
  {
    name: "Семён Чекалкин Александрович",
    role: "Разработчик · K3342, поток 1.2",
    desc: "Математическая постановка задач посёлка, интеграция динамического программирования Беллмана и дизайн 2D-карты.",
    avatarSrc: "./avatars/semen.jpg",
    avatarPos: "50% 20%",
    initials: "СЧ",
    accent: "linear-gradient(135deg, #5ea5c4, #284b5c)",
  },
];

function renderTeamCard(person: TeamPerson): string {
  const avatar = person.avatarSrc
    ? `<div class="pres-avatar"><img src="${person.avatarSrc}" alt="${safe(person.name)}" style="object-position:${person.avatarPos ?? "50% 25%"}" /></div>`
    : `<div class="pres-avatar is-initials" style="background:${person.accent}"><span>${safe(person.initials)}</span></div>`;
  return `
    <article class="pres-person-card">
      ${avatar}
      <h3>${safe(person.name)}</h3>
      <span class="pres-person-role">${safe(person.role)}</span>
      ${person.desc ? `<p>${safe(person.desc)}</p>` : ""}
    </article>
  `;
}

function renderTitleHeroSvg(): string {
  return `
    <svg viewBox="0 0 460 360" class="pres-hero-svg" aria-hidden="true">
      <defs>
        <linearGradient id="isoFloorDark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#2c2a24" />
          <stop offset="100%" stop-color="#1d1c18" />
        </linearGradient>
        <linearGradient id="isoSunDark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f6cc70" />
          <stop offset="100%" stop-color="#d4892a" />
        </linearGradient>
      </defs>
      <!-- Isometric colony diamond base -->
      <polygon points="230,52 426,158 230,276 34,158" fill="url(#isoFloorDark)" stroke="#4f493c" stroke-width="2" class="anim-pop" />
      <polygon points="34,158 230,276 230,298 34,180" fill="#181714" class="anim-pop" />
      <polygon points="426,158 230,276 230,298 426,180" fill="#12110e" class="anim-pop" />

      <!-- Isometric Substation Center -->
      <polygon points="230,115 280,143 230,172 180,143" fill="#4f483a" class="anim-pop delay-1" />
      <polygon points="180,143 230,172 230,210 180,181" fill="#353128" class="anim-pop delay-1" />
      <polygon points="280,143 230,172 230,210 280,181" fill="#25221c" class="anim-pop delay-1" />
      <circle cx="230" cy="143" r="11" fill="url(#isoSunDark)" class="anim-pulse" />

      <!-- Diesel Station (Left) -->
      <polygon points="120,130 162,153 120,176 78,153" fill="#b87236" class="anim-pop delay-2" />
      <polygon points="78,153 120,176 120,204 78,181" fill="#824e24" class="anim-pop delay-2" />
      <polygon points="162,153 120,176 120,204 162,181" fill="#5e3819" class="anim-pop delay-2" />

      <!-- Pump & Water (Right) -->
      <polygon points="340,132 384,155 340,178 296,155" fill="#4f8da6" class="anim-pop delay-2" />
      <polygon points="296,155 340,178 340,206 296,183" fill="#356175" class="anim-pop delay-2" />
      <polygon points="384,155 340,178 340,206 384,183" fill="#264757" class="anim-pop delay-2" />

      <!-- Greenhouse & Houses (Bottom) -->
      <polygon points="230,192 276,218 230,244 184,218" fill="#6b9657" class="anim-pop delay-3" />
      <polygon points="184,218 230,244 230,264 184,238" fill="#4c6e3d" class="anim-pop delay-3" />
      <polygon points="276,218 230,244 230,264 276,238" fill="#39522d" class="anim-pop delay-3" />

      <!-- Animated power lines connecting nodes -->
      <path d="M120 153 L230 143 L340 155" fill="none" stroke="#e2a743" stroke-width="3.2" stroke-linecap="round" pathLength="100" class="anim-draw delay-2" />
      <path d="M230 143 L230 218" fill="none" stroke="#5ea5c4" stroke-width="3.2" stroke-linecap="round" pathLength="100" class="anim-draw delay-3" />

      <!-- Floating method tags -->
      <g class="anim-fade-up delay-1">
        <rect x="64" y="88" width="110" height="26" rx="13" fill="#1e1c18" stroke="#595040" />
        <text x="119" y="105" text-anchor="middle" font-size="11" font-weight="700" fill="#f4eee2">01 · Ломаные</text>
      </g>
      <g class="anim-fade-up delay-2">
        <rect x="175" y="42" width="110" height="26" rx="13" fill="#1e1c18" stroke="#595040" />
        <text x="230" y="59" text-anchor="middle" font-size="11" font-weight="700" fill="#f4eee2">02 · ККТ / Сеть</text>
      </g>
      <g class="anim-fade-up delay-3">
        <rect x="286" y="88" width="114" height="26" rx="13" fill="#1e1c18" stroke="#595040" />
        <text x="343" y="105" text-anchor="middle" font-size="11" font-weight="700" fill="#f4eee2">03 · Симплекс</text>
      </g>
      <g class="anim-fade-up delay-4">
        <rect x="170" y="308" width="120" height="26" rx="13" fill="#e2a743" />
        <text x="230" y="325" text-anchor="middle" font-size="11" font-weight="800" fill="#17140d">04 · Беллман ДП</text>
      </g>
    </svg>
  `;
}

function renderBrokenLinesAnimatedSvg(): string {
  const f = (x: number) => (x - 0.7) ** 2 + 0.4 * x + 0.03 * Math.sin(6 * Math.PI * x);
  const xs = Array.from({ length: 61 }, (_, i) => i / 60);
  const mapX = (x: number) => 42 + x * 396;
  const mapY = (y: number) => 185 - ((y - 0.15) / 0.85) * 145;
  const curveD = xs
    .map((x, idx) => `${idx === 0 ? "M" : "L"}${mapX(x).toFixed(1)} ${mapY(f(x)).toFixed(1)}`)
    .join(" ");

  const samples = [0, 0.48, 1.0];
  const envD = xs
    .map((x, idx) => {
      const val = Math.max(...samples.map((sx) => f(sx) - 1.2 * Math.abs(x - sx)));
      return `${idx === 0 ? "M" : "L"}${mapX(x).toFixed(1)} ${Math.min(198, mapY(val)).toFixed(1)}`;
    })
    .join(" ");

  const optX = mapX(0.48);
  const optY = mapY(f(0.48));

  return `
    <svg viewBox="0 0 460 220" class="pres-chart-svg">
      <line x1="42" y1="25" x2="42" y2="190" stroke="#4f483c" stroke-width="1.5" />
      <line x1="42" y1="190" x2="442" y2="190" stroke="#4f483c" stroke-width="1.5" />
      <line x1="42" y1="110" x2="442" y2="110" stroke="#2d2a23" stroke-dasharray="4 4" />
      <line x1="42" y1="60" x2="442" y2="60" stroke="#2d2a23" stroke-dasharray="4 4" />

      <text x="48" y="20" font-size="11" fill="#ada392">C(x) · потери и износ</text>
      <text x="438" y="180" text-anchor="end" font-size="10.5" fill="#ada392">Нагрузка x ∈ [0; 1]</text>
      <text x="${mapX(0)}" y="206" text-anchor="middle" font-size="10" fill="#ada392">0</text>
      <text x="${optX.toFixed(1)}" y="206" text-anchor="middle" font-size="10" font-weight="700" fill="#e2a743">x*≈0,48</text>
      <text x="${mapX(1)}" y="206" text-anchor="middle" font-size="10" fill="#ada392">1,0</text>

      <path d="${envD}" fill="none" stroke="#86ad6e" stroke-width="2.4" stroke-dasharray="6 4" pathLength="100" class="anim-draw delay-2" />
      <path d="${curveD}" fill="none" stroke="#e2a743" stroke-width="3.2" stroke-linecap="round" pathLength="100" class="anim-draw" />

      <line x1="${optX.toFixed(1)}" y1="${optY.toFixed(1)}" x2="${optX.toFixed(1)}" y2="190" stroke="#e2a743" stroke-dasharray="4 3" class="anim-fade-up delay-3" />
      <circle cx="${optX.toFixed(1)}" cy="${optY.toFixed(1)}" r="6" fill="#e2a743" stroke="#171613" stroke-width="2" class="anim-pop delay-3" />
      <rect x="${(optX + 10).toFixed(1)}" y="${(optY - 14).toFixed(1)}" width="114" height="22" rx="6" fill="#e2a743" class="anim-fade-up delay-3" />
      <text x="${(optX + 67).toFixed(1)}" y="${(optY + 1).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="#17140d" class="anim-fade-up delay-3">min C ≈ 0,216</text>
    </svg>
  `;
}

function renderKktAnimatedSvg(): string {
  const curve = (w: number) =>
    Array.from({ length: 41 }, (_, i) => {
      const e = (i / 40) * 5;
      const x = 44 + (e / 5) * 390;
      const y = 186 - ((w * Math.log1p(e)) / 14) * 145;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(" ");

  return `
    <svg viewBox="0 0 460 220" class="pres-chart-svg">
      <line x1="44" y1="24" x2="44" y2="188" stroke="#4f483c" stroke-width="1.5" />
      <line x1="44" y1="188" x2="440" y2="188" stroke="#4f483c" stroke-width="1.5" />
      <text x="50" y="20" font-size="11" fill="#ada392">Uᵢ(e) = wᵢ · ln(1 + eᵢ)</text>
      <text x="436" y="205" text-anchor="end" font-size="11" fill="#ada392">Энергия линии e (кВт)</text>

      <path d="${curve(8)}" fill="none" stroke="#86ad6e" stroke-width="3" pathLength="100" class="anim-draw" />
      <path d="${curve(6)}" fill="none" stroke="#5ea5c4" stroke-width="2.8" pathLength="100" class="anim-draw delay-1" />
      <path d="${curve(2)}" fill="none" stroke="#d85f45" stroke-width="2.5" stroke-dasharray="6 4" pathLength="100" class="anim-draw delay-2" />

      <g class="anim-fade-up delay-2">
        <rect x="292" y="26" width="144" height="62" rx="8" fill="#181713" stroke="#433e34" />
        <text x="304" y="45" font-size="10.5" font-weight="700" fill="#a8d48b">● Дома (w=8 в криз.)</text>
        <text x="304" y="61" font-size="10.5" font-weight="700" fill="#7ac0de">● Насосная (w=6..8)</text>
        <text x="304" y="77" font-size="10.5" font-weight="700" fill="#eb7d63">● Цех (жертвуется)</text>
      </g>
    </svg>
  `;
}

function renderSimplexAnimatedSvg(): string {
  const mx = (c: number) => 46 + (c / 1.5) * 350;
  const my = (p: number) => 186 - (p / 2.8) * 148;
  const poly = `${mx(0)},${my(0)} ${mx(1)},${my(0)} ${mx(1)},${my(1.4)} ${mx(0)},${my(2.4)}`;

  return `
    <svg viewBox="0 0 460 220" class="pres-chart-svg">
      <line x1="46" y1="24" x2="46" y2="188" stroke="#4f483c" stroke-width="1.5" />
      <line x1="46" y1="188" x2="430" y2="188" stroke="#4f483c" stroke-width="1.5" />
      <text x="54" y="20" font-size="11" fill="#ada392">Детали p</text>
      <text x="428" y="205" text-anchor="end" font-size="11" fill="#ada392">Кабель c</text>

      <polygon points="${poly}" fill="rgba(134, 173, 110, 0.18)" class="anim-pop delay-2" />
      <line x1="${mx(1)}" y1="28" x2="${mx(1)}" y2="188" stroke="#e2a743" stroke-width="2" stroke-dasharray="5 4" pathLength="100" class="anim-draw" />
      <line x1="${mx(0)}" y1="${my(2.4)}" x2="${mx(1.4)}" y2="${my(1.0)}" stroke="#86ad6e" stroke-width="2.6" pathLength="100" class="anim-draw delay-1" />
      <polyline points="${poly}" fill="none" stroke="#86ad6e" stroke-width="2.5" pathLength="100" class="anim-draw delay-2" />

      <circle cx="${mx(1)}" cy="${my(1.4)}" r="6" fill="#e2a743" stroke="#171613" stroke-width="2" class="anim-pop delay-3" />
      <rect x="${mx(1) + 10}" y="${my(1.4) - 16}" width="118" height="22" rx="6" fill="#e2a743" class="anim-fade-up delay-3" />
      <text x="${mx(1) + 69}" y="${my(1.4) - 1}" text-anchor="middle" font-size="10" font-weight="800" fill="#17140d" class="anim-fade-up delay-3">max Z = 5c + 4p</text>
    </svg>
  `;
}

function renderThresholdAnimatedSvg(): string {
  const thrY = 186 - 0.78 * 145;
  return `
    <svg viewBox="0 0 460 220" class="pres-chart-svg">
      <line x1="46" y1="24" x2="46" y2="188" stroke="#4f483c" stroke-width="1.5" />
      <line x1="46" y1="188" x2="430" y2="188" stroke="#4f483c" stroke-width="1.5" />

      <rect x="47" y="${thrY.toFixed(1)}" width="382" height="${(187 - thrY).toFixed(1)}" fill="rgba(216, 95, 69, 0.10)" class="anim-pop" />
      <line x1="46" y1="${thrY.toFixed(1)}" x2="430" y2="${thrY.toFixed(1)}" stroke="#d85f45" stroke-width="2.4" stroke-dasharray="7 4" pathLength="100" class="anim-draw delay-1" />

      <g>
        <rect x="92" y="${(188 - 0.49 * 145).toFixed(1)}" width="54" height="${(0.49 * 145).toFixed(1)}" rx="6" fill="#d85f45" class="anim-grow-y delay-1" />
        <text x="119" y="205" text-anchor="middle" font-size="10.5" fill="#ada392">Авария (49%)</text>
      </g>
      <g>
        <rect x="204" y="${(188 - 0.82 * 145).toFixed(1)}" width="54" height="${(0.82 * 145).toFixed(1)}" rx="6" fill="#86ad6e" class="anim-grow-y delay-2" />
        <text x="231" y="205" text-anchor="middle" font-size="10.5" font-weight="700" fill="#cfe8be">Норма (82%)</text>
      </g>
      <g>
        <rect x="316" y="${(188 - 0.98 * 145).toFixed(1)}" width="54" height="${(0.98 * 145).toFixed(1)}" rx="6" fill="#e2a743" class="anim-grow-y delay-3" />
        <text x="343" y="205" text-anchor="middle" font-size="10.5" font-weight="700" fill="#fae0aa">Эталон (98%)</text>
      </g>
      <text x="54" y="${(thrY - 7).toFixed(1)}" text-anchor="start" font-size="10.5" font-weight="700" fill="#ff8e78">Порог выживания 78%</text>
    </svg>
  `;
}

export function renderPresentationDemoResult(demo: PresentationDemoState): string {
  const cfg = getEnduranceShiftConfig(0, 0);
  const state = createInitialGridState(cfg);

  const ops = optimalShiftOperations(state, cfg)!;
  const broken = solveBrokenLinesToEnd(0, cfg.diesel.maxLoad, cfg.diesel);
  const dieselOptX = broken.best?.x ?? ops.dieselLoad;
  const dieselOptCost = broken.best?.value ?? 0.216;
  const dieselOptEnergy = cfg.diesel.baseEnergy + cfg.diesel.energyPerLoad * dieselOptX;
  const solar = getSolarEnergy(state, cfg);
  const caps = getEnergyCaps(
    { residential: true, branch: demo.branchSwitchOn, pump: true, workshop: true },
    cfg,
    state,
  );
  const lagOpt = solveLagrangeToEnd(
    Math.max(0, cfg.diesel.baseEnergy + cfg.diesel.energyPerLoad * Math.min(cfg.diesel.maxLoad, Math.max(0, demo.dieselX)) + solar - demo.batteryDelta),
    cfg.lagrange.weights,
    [caps.residential, caps.pump, caps.workshop],
  );
  const prodOpt = solveProductionPlanToEnd(state, demo.workPower, cfg);
  const dpOpt = solveGridDpToEnd(state, cfg, ops);

  const res = simulateShiftExecution(
    state,
    {
      dieselLoad: demo.dieselX,
      batteryDelta: demo.batteryDelta,
      switches: { residential: true, branch: demo.branchSwitchOn, pump: true, workshop: true },
      energy: { residential: demo.resPower, pump: demo.pumpPower, workshop: demo.workPower },
      production: {
        cable: prodOpt.plan?.cable ?? 0,
        parts: prodOpt.plan?.parts ?? 0,
      },
      recoveryAction: "repair",
    },
    cfg,
    {
      dieselOptimalX: dieselOptX,
      dieselOptimalCost: dieselOptCost,
      dieselOptimalEnergy: dieselOptEnergy,
      lagrangeOptimalUtility: lagOpt.utility,
      lagrangeOptimalAllocation: lagOpt.allocation,
      simplexOptimalValue: prodOpt.objectiveValue ?? 0,
      simplexOptimalPlan: prodOpt.plan ?? { cable: 0, parts: 0 },
      dpOptimalValue: dpOpt.initialValue,
      dpOptimalAction: dpOpt.policy[0]?.action ?? null,
      dpChosenValue: dpOpt.initialValue,
    },
  );

  const effPct = Math.round((res.evaluation?.overallEfficiency ?? 0) * 100);
  const hasAccidents = res.accidents.length > 0;
  const isFatal = res.casualtiesInShift.length > 0;
  const statusTone = isFatal || hasAccidents ? "is-danger" : res.evaluation?.survivedThreshold ? "is-ok" : "is-warn";

  return `
    <div class="demo-status-card ${statusTone}">
      <div class="demo-status-head">
        <strong>${
          isFatal
            ? "☠ КАТАСТРОФА В ПОСЁЛКЕ"
            : hasAccidents
              ? "💥 АВАРИЯ В СЕТИ"
              : "✅ ПОСЁЛОК ПЕРЕЖИЛ СМЕНУ"
        }</strong>
        <span>Эффективность: <b>${effPct}%</b> (порог ≥ 78%)</span>
      </div>
      <div class="demo-metrics-row">
        <div><span>Бюджет E</span><b>${fmt(res.energyBudget)} кВт</b></div>
        <div><span>Запрошено</span><b>${fmt(res.energyAllocated)} кВт</b></div>
        <div><span>Вода W</span><b>${fmt(res.nextState?.water ?? 0)}</b></div>
        <div><span>Комфорт</span><b>${res.comfortAfter}/5</b></div>
        <div><span>Потери</span><b>${res.casualtiesInShift.length} чел.</b></div>
      </div>
      <div class="demo-timeline-mini">
        ${res.timeline
          .slice(0, 4)
          .map(
            (ev) => `<div class="timeline-item is-${ev.severity}">
              <strong>${safe(ev.title)}</strong>
              <span>${safe(ev.detail)}</span>
            </div>`,
          )
          .join("")}
      </div>
    </div>
  `;
}

function renderSlideContent(slideIndex: number, demo: PresentationDemoState): string {
  switch (slideIndex) {
    case 0:
      return `
        <div class="pres-slide-two pres-slide-hero">
          <div class="pres-hero-copy anim-fade-up">
            <span class="pres-kicker">КУРСОВЫЙ ПРОЕКТ · МЕТОДЫ ОПТИМИЗАЦИИ · ИТМО</span>
            <h1 class="pres-h1">Последняя линия</h1>
            <p class="pres-subtitle">От аварийного отключения после шторма к устойчивой энергосистеме посёлка</p>

            <div class="pres-block">
              <h3>Задача оптимизации</h3>
              <p>Найти экономичный режим дизеля, распределить энергию по условиям ККТ, максимизировать выпуск цеха симплекс-методом и выбрать проект на ближайшие три смены.</p>
            </div>

            <div class="pres-block">
              <h3>Задача разработки</h3>
              <p>Создать симулятор без автоподсказок и «защиты от дурака», где математические просчёты напрямую вызывают перегрузки, сгорание трансформаторов и разбор ошибок в Post-Mortem.</p>
            </div>
          </div>

          <div class="pres-hero-visual">
            ${renderTitleHeroSvg()}
          </div>
        </div>
      `;

    case 1:
      return `
        <div class="pres-slide-col">
          <h2 class="pres-h2 anim-fade-up">Команда проекта</h2>
          <div class="pres-team-groups">
            <div class="pres-team-section">
              <span class="pres-group-title">Преподаватели и кураторство</span>
              <div class="pres-people-pair">
                ${MENTORS.map(renderTeamCard).join("")}
              </div>
            </div>
            <div class="pres-team-section">
              <span class="pres-group-title">Разработчики (студенты)</span>
              <div class="pres-people-pair">
                ${DEVELOPERS.map(renderTeamCard).join("")}
              </div>
            </div>
          </div>
        </div>
      `;

    case 2:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">АРХИТЕКТУРА ОПТИМИЗАЦИИ</span>
          <h2 class="pres-h2 anim-fade-up">Четыре метода в единой цепочке решений</h2>
          <div class="pres-chain-row">
            <div class="pres-chain-card anim-fade-up">
              <span class="pres-badge-num">01</span>
              <h3>Пиявского–Шуберта</h3>
              <p>Поиск минимума невыпуклых потерь дизеля C(x) и управление батареей ΔB.</p>
              <div class="pres-arrow-tag">Выход ➔ Бюджет E</div>
            </div>
            <div class="pres-chain-connector" aria-hidden="true">
              <svg viewBox="0 0 40 24"><path d="M2 12 L34 12 M26 5 L34 12 L26 19" fill="none" stroke="#e2a743" stroke-width="2.5" pathLength="100" class="anim-draw delay-1" /></svg>
            </div>
            <div class="pres-chain-card anim-fade-up delay-1">
              <span class="pres-badge-num">02</span>
              <h3>Лагранж и ККТ</h3>
              <p>Распределение бюджета E между жильём, насосной и цехом при лимитах cᵢ.</p>
              <div class="pres-arrow-tag">Выход ➔ Энергия цеха e_w</div>
            </div>
            <div class="pres-chain-connector" aria-hidden="true">
              <svg viewBox="0 0 40 24"><path d="M2 12 L34 12 M26 5 L34 12 L26 19" fill="none" stroke="#5ea5c4" stroke-width="2.5" pathLength="100" class="anim-draw delay-2" /></svg>
            </div>
            <div class="pres-chain-card anim-fade-up delay-2">
              <span class="pres-badge-num">03</span>
              <h3>Симплекс-метод</h3>
              <p>Оптимальный выпуск кабеля и деталей (c, p) из энергии e_w и сырья M, K.</p>
              <div class="pres-arrow-tag">Выход ➔ Ресурсы (c, p)</div>
            </div>
            <div class="pres-chain-connector" aria-hidden="true">
              <svg viewBox="0 0 40 24"><path d="M2 12 L34 12 M26 5 L34 12 L26 19" fill="none" stroke="#86ad6e" stroke-width="2.5" pathLength="100" class="anim-draw delay-3" /></svg>
            </div>
            <div class="pres-chain-card anim-fade-up delay-3">
              <span class="pres-badge-num">04</span>
              <h3>Уравнение Беллмана</h3>
              <p>Выбор стройки на горизонте T смен (опора Б1–Б2, теплица, водоочиститель).</p>
              <div class="pres-arrow-tag">Выход ➔ Состояние S_{t+1}</div>
            </div>
          </div>

          <div class="pres-note-card anim-fade-up delay-3">
            <strong>Ключевой педагогический принцип:</strong> игрок сам выполняет роль алгоритма — вводит параметры вручную, а скрытый эталон оценивает отклонение от оптимума только после запуска смены.
          </div>
        </div>
      `;

    case 3:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">ПРОХОЖДЕНИЕ НА ВЫНОСЛИВОСТЬ</span>
          <h2 class="pres-h2 anim-fade-up">Смены и условия выживания</h2>
          <div class="pres-slide-two">
            <div class="pres-card anim-fade-up">
              <h3>Этапы прохождения</h3>
              <ul class="pres-list">
                <li><b>Смены 1–2</b> — восстановление после шторма.</li>
                <li><b>Смены 3–6</b> — затяжной циклон.</li>
                <li><b>Смены 7–10</b> — водный кризис.</li>
                <li><b>С 11-й смены</b> — чередование кризисов и восстановления.</li>
              </ul>
              <p>Десятая смена — контрольная отметка. Игра продолжается до критического отказа посёлка.</p>
            </div>
            <div class="pres-card anim-fade-up delay-1">
              <h3>Как формируется смена</h3>
              <ul class="pres-list">
                <li>Номер смены задаёт этап и базовую погоду. События меняют расход воды, приоритеты и ограничения сети.</li>
                <li>Первые 10 событий заданы заранее. С 11-й смены события выбираются из наборов по начальному случайному числу прохождения.</li>
                <li>На чётных сменах начиная с четвёртой может прийти оперативная вводная. Её проверяют на наличие допустимого плана.</li>
                <li>Запасы, постройки и повреждения переходят между сменами. Штаб показывает прогноз на три смены.</li>
              </ul>
              <p>Начальное число сохраняется вместе с прохождением, поэтому поздние события воспроизводимы.</p>
            </div>
          </div>
        </div>
      `;

    case 4:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">МЕТОД 01 · ОДНОМЕРНАЯ ГЛОБАЛЬНАЯ ОПТИМИЗАЦИЯ</span>
          <h2 class="pres-h2 anim-fade-up">Метод ломаных (Пиявского–Шуберта)</h2>
          <div class="pres-slide-two">
            <div class="pres-card anim-fade-up">
              <h3>Математическая модель дизеля</h3>
              <div class="pres-formula">C(x) = (x − 0,7)² + 0,4x + 0,03·sin(6πx),  L ≥ 1,2</div>
              <p>Игрок определяет допустимый отрезок по топливу <code>0 ≤ x ≤ min(x_max, (F − 0,2)/0,8)</code>, вручную выставляет точки замера и строит нижнюю оценочную ломаную <code>ℓ(x)</code> до точности <code>ε ≤ 0,05</code>.</p>
              <ul class="pres-list">
                <li><b>Выработка:</b> <code>E_диз(x) = 2 + 8x</code> + заряд/разряд батареи <code>ΔB</code>.</li>
                <li><b>Физика ошибки:</b> разгон <code>x &gt; 1</code> или сухой ход без топлива приводят к перегреву и взрыву дизель-генератора.</li>
              </ul>
            </div>
            <div class="pres-card anim-fade-up delay-1">
              <h3>График C(x) и оценочной ломаной</h3>
              ${renderBrokenLinesAnimatedSvg()}
              <p class="pres-caption">Кривая и нижняя огибающая рисуются при переходе: синусоида делает задачу многоэкстремальной, требуя глобального поиска.</p>
            </div>
          </div>
        </div>
      `;

    case 5:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">МЕТОД 02 · НЕЛИНЕЙНОЕ ПРОГРАММИРОВАНИЕ</span>
          <h2 class="pres-h2 anim-fade-up">Множители Лагранжа и условия ККТ</h2>
          <div class="pres-slide-two">
            <div class="pres-card anim-fade-up">
              <h3>Распределение мощности по веткам</h3>
              <div class="pres-formula">max U(e) = Σ wᵢ·ln(1 + eᵢ),   eᵢ*(λ) = clip(wᵢ/λ − 1, 0, cᵢ)</div>
              <p>Динамические волны меняют веса приоритетов <code>w = (w_r, w_p, w_w)</code> и потолки линий <code>cᵢ</code>. В кризис медотсека или перемерзания водозабора веса смещаются, заставляя пересчитывать <code>λ</code>.</p>
              <ul class="pres-list">
                <li><b>Перегруз ветки (eᵢ &gt; cᵢ):</b> сгорает линейный трансформатор на подстанции и падает мощность узла до ремонта.</li>
                <li><b>Перегруз шины (Σeᵢ &gt; E):</b> срабатывает блэкаут посёлка; замыкание оборванной ветки Б1–Б2 вызывает КЗ.</li>
              </ul>
            </div>
            <div class="pres-card anim-fade-up delay-1">
              <h3>Профили полезности потребителей</h3>
              ${renderKktAnimatedSvg()}
              <p class="pres-caption">Вогнутость логарифма даёт убывающую предельную полезность: при дефиците оптимально отключать или урезать второстепенный цех.</p>
            </div>
          </div>
        </div>
      `;

    case 6:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">МЕТОДЫ 03 И 04 · ПРОИЗВОДСТВО И СТРАТЕГИЯ РАЗВИТИЯ</span>
          <h2 class="pres-h2 anim-fade-up">Симплекс-метод и динамическое программирование</h2>
          <div class="pres-slide-two">
            <div class="pres-card anim-fade-up">
              <h3>03 · Симплекс-метод для одной смены</h3>
              <div class="pres-formula">max Z(c, p) = 5c + 4p  при  A·(c, p)ᵀ ≤ b</div>
              <p>Выпуск кабеля <code>c</code> и деталей <code>p</code> ограничен энергией цеха <code>e_w</code> из этапа 02, лимитом станка и запасами металла <code>M</code> и компонентов <code>K</code>.</p>
              ${renderSimplexAnimatedSvg()}
              <p class="pres-caption">Превышение допустимого многогранника заклинивает станок и портит половину сырья.</p>
            </div>
            <div class="pres-card anim-fade-up delay-1">
              <h3>04 · Уравнение Беллмана на горизонте T смен</h3>
              <div class="pres-formula">V_t(S) = max_{a ∈ U(S)} [ r(S, a) + V_{t+1}(T(S, a)) ]</div>
              <p>Обратная индукция с конца горизонта оценивает, какая постройка на 2D-карте открывает выживание в поздних холодных/засушливых сменах:</p>
              <table class="pres-table">
                <thead>
                  <tr><th>Проект развития</th><th>Затраты (каб/дет)</th><th>Эффект со след. смены</th></tr>
                </thead>
                <tbody>
                  <tr class="is-highlight"><td>Ремонт Б1–Б2</td><td>1,0 / 0,5</td><td>r=+4 · питание жилых блоков</td></tr>
                  <tr><td>Инвертор</td><td>0,5 / 0,5</td><td>r=+2 · +0,5 солнечной энергии</td></tr>
                  <tr><td>Теплица</td><td>0,6 / 0,5</td><td>r=+3 · +0,6 цех и +0,35 воды</td></tr>
                  <tr><td>Водоочиститель</td><td>0,5 / 0,8</td><td>r=+3 · КПД насоса +0,25 и +0,45💧</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

    case 7:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">ЖИВАЯ ПЕСОЧНИЦА · ПОПРОБУЙТЕ МЕХАНИКУ ПРЯМО СЕЙЧАС</span>
          <h2 class="pres-h2 anim-fade-up">Интерактивная демонстрация игрового процесса</h2>
          <div class="pres-slide-two">
            <div class="pres-card anim-fade-up">
              <div class="demo-preset-row">
                <button type="button" class="chip-button" data-pres-preset="optimal">✓ Оптимум</button>
                <button type="button" class="chip-button" data-pres-preset="line-burn">💥 Перегруз ветки</button>
                <button type="button" class="chip-button" data-pres-preset="blackout">⚡ Перегруз шины</button>
                <button type="button" class="chip-button" data-pres-preset="short-circuit">🔥 Замкнуть Б1–Б2</button>
              </div>

              <div class="demo-controls-grid">
                <label class="demo-slider">
                  <span>01 · Нагрузка дизеля <b>x = <em id="demo-val-x">${fmt(demo.dieselX)}</em></b></span>
                  <input type="range" min="0" max="1.35" step="0.02" value="${demo.dieselX}" data-pres-demo-input="dieselX" />
                </label>
                <label class="demo-slider">
                  <span>01 · Батарея <b>ΔB = <em id="demo-val-b">${fmt(demo.batteryDelta)}</em></b></span>
                  <input type="range" min="-0.5" max="0.8" step="0.05" value="${demo.batteryDelta}" data-pres-demo-input="batteryDelta" />
                </label>
                <label class="demo-slider">
                  <span>02 · Дома (лимит 5,0) <b>e_r = <em id="demo-val-res">${fmt(demo.resPower)}</em></b></span>
                  <input type="range" min="0" max="6.2" step="0.1" value="${demo.resPower}" data-pres-demo-input="resPower" />
                </label>
                <label class="demo-slider">
                  <span>02 · Насос (лимит 4,0) <b>e_p = <em id="demo-val-pump">${fmt(demo.pumpPower)}</em></b></span>
                  <input type="range" min="0" max="5.2" step="0.1" value="${demo.pumpPower}" data-pres-demo-input="pumpPower" />
                </label>
                <label class="demo-slider">
                  <span>02 · Цех (лимит 2,8) <b>e_w = <em id="demo-val-work">${fmt(demo.workPower)}</em></b></span>
                  <input type="range" min="0" max="3.8" step="0.1" value="${demo.workPower}" data-pres-demo-input="workPower" />
                </label>
                <label class="demo-toggle-row">
                  <input type="checkbox" ${demo.branchSwitchOn ? "checked" : ""} data-pres-demo-branch />
                  <span>Рубильник оборванной линии Б1–Б2 (${demo.branchSwitchOn ? "ВКЛ ⚠" : "ВЫКЛ"})</span>
                </label>
              </div>
              <p class="pres-caption">Двигайте ползунки или выберите пресет — движок <code>simulateShiftExecution</code> мгновенно просчитает реальный исход смены.</p>
            </div>

            <div class="pres-card anim-fade-up delay-1">
              <h3>Реакция энергосети и эффективность</h3>
              <div id="pres-demo-live">
                ${renderPresentationDemoResult(demo)}
              </div>
            </div>
          </div>
        </div>
      `;

    case 8:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">ОПЫТ РАЗРАБОТКИ · ЧАСТЬ 1: ГЕЙМДИЗАЙН И БАЛАНС</span>
          <h2 class="pres-h2 anim-fade-up">Сложности геймплея и найденные решения</h2>
          <div class="pres-challenges-grid">
            <article class="pres-challenge-card anim-fade-up">
              <div class="challenge-badge is-problem">Сложность 1 · Отвлечение от математики</div>
              <h3>Первая версия с экшеном мешала учиться</h3>
              <p>В раннем прототипе были беготня персонажем, тушение случайных пожаров и мечи — вместо анализа формул игрок тратил внимание на аркаду, а потом подсказки UI делали расчёт за него.</p>
              <div class="challenge-solution"><b>Решение:</b> перевели игру в спокойный темп диспетчера с паузой, убрали автоподстановки, шаговые подсказки и маркеры ответов <code>★</code> во всех 4 станциях.</div>
            </article>

            <article class="pres-challenge-card anim-fade-up delay-1">
              <div class="challenge-badge is-problem">Сложность 2 · «Защита от дурака» vs идеальность</div>
              <h3>Блокировки не давали ошибиться, а оптимум душил</h3>
              <p>Если UI запрещает ввод неверных чисел — игрок не видит физику последствий. Но требовать 100% математического идеала тоже несправедливо.</p>
              <div class="challenge-solution"><b>Решение:</b> разрешили любые провальные решения, подключили аварии (взрывы, сгорание трансформаторов, гибель жителей), разбор Post-Mortem и порог выживания <code>78%</code> в <code>BALANCE_CONFIG</code>.</div>
            </article>

            <article class="pres-challenge-card anim-fade-up delay-2">
              <div class="challenge-badge is-problem">Сложность 3 · Заучивание одного паттерна</div>
              <h3>Статичные смены проходились по одной шпаргалке</h3>
              <p>Один раз найдя <code>x ≈ 0,48</code> и фиксированные потоки, можно было повторять один и тот же набор цифр каждую партию.</p>
              <div class="challenge-solution"><b>Решение:</b> создали менеджер волн и сбоев <code>events.ts</code>, меняющий приоритеты ККТ, каналы, солнце и воду (вплоть до кризисного урезания цеха) с пересчётом станций <code>↻</code>.</div>
            </article>
          </div>
        </div>
      `;

    case 9:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">ОБРАТНАЯ СВЯЗЬ УЧАСТНИКОВ</span>
          <h2 class="pres-h2 anim-fade-up">Опыт работы над проектом</h2>
          <div class="pres-slide-two">
            <div class="pres-card anim-fade-up">
              <h3>Руслан Ковалёв</h3>
              <p>Создание игры стало для меня интересным опытом работы с TypeScript, Vite, Canvas и Web Audio API. Я смог применить этот стек для реализации симуляции, интерфейса и звукового сопровождения.</p>
              <p>Проектный формат обучения позволил пройти путь от идеи и математических моделей до работающего приложения, а затем проверить и доработать его по результатам тестирования.</p>
            </div>
            <div class="pres-card anim-fade-up delay-1">
              <h3>Семён Чекалкин</h3>
              <p>Проект помог мне закрепить изученные на курсе методы оптимизации. При работе над игровыми задачами я смог проследить, как постановка задачи, ограничения и выбор метода влияют на полученное решение.</p>
              <p>Создание игры помогло применить теорию к связанным практическим ситуациям и увидеть, как результаты расчётов отражаются на развитии посёлка.</p>
            </div>
          </div>
        </div>
      `;

    case 10:
    default:
      return `
        <div class="pres-slide-col">
          <span class="pres-kicker">ОПЫТ РАЗРАБОТКИ · ЧАСТЬ 2: АЛГОРИТМЫ, ИНЖЕНЕРИЯ И ИТОГ</span>
          <h2 class="pres-h2 anim-fade-up">Технические сложности, порог 78% и верификация</h2>
          <div class="pres-slide-two">
            <div class="pres-card anim-fade-up">
              <h3>Технические вызовы и как мы их закрыли</h3>
              <ul class="pres-list">
                <li><b>Беллман в прохождении на выносливость.</b> Штаб планирует на ближайшие три смены и пересчитывает прогноз при смене условий. Терминальная оценка учитывает комфорт и запасы.</li>
                <li><b>Баг «двойного клика» в HUD:</b> обновление <code>innerHTML</code> каждые 300 мс в <code>requestAnimationFrame</code> сносило кнопку между <code>pointerdown</code> и <code>click</code>. <i>Решение:</i> мемоизация DOM и блокировка перерисовки при активном клике.</li>
                <li><b>3D-проекция сцены меню:</b> положительный угол наклона переворачивал камеру под остров. <i>Решение:</i> аэросъёмка с <code>camY = 8,4</code>, <code>pitch = −0,44</code> и парящий низкополигональный остров.</li>
              </ul>
              <div class="pres-final-cta">
                <button type="button" class="primary-button" data-pres-play>▶ Перейти к игре</button>
              </div>
            </div>

            <div class="pres-card anim-fade-up delay-1">
              <h3>Оценка решений (порог 78%) и автотесты</h3>
              ${renderThresholdAnimatedSvg()}
              <p class="pres-caption">Автотесты проверяют методы оптимизации, переходы между этапами, перенос запасов и построек, аварии и сохранение прохождения.</p>
            </div>
          </div>
        </div>
      `;
  }
}

export function renderPresentationOverlay(
  slideIndex: number,
  isFullscreen: boolean,
  demo: PresentationDemoState = DEFAULT_PRES_DEMO,
): string {
  const safeIdx = Math.max(0, Math.min(TOTAL_PRESENTATION_SLIDES - 1, slideIndex));
  const isFirst = safeIdx === 0;
  const isLast = safeIdx === TOTAL_PRESENTATION_SLIDES - 1;

  return `
    <div class="pres-backdrop" role="dialog" aria-modal="true" aria-label="Презентация проекта">
      <div class="pres-deck">
        <div class="pres-stage" data-slide-key="${safeIdx}">
          ${renderSlideContent(safeIdx, demo)}
        </div>

        <footer class="pres-footer">
          <div class="pres-nav-left">
            <button type="button" class="pres-btn-icon" data-pres-prev ${isFirst ? "disabled" : ""} aria-label="Предыдущий слайд">←</button>
            <span class="pres-counter">${safeIdx + 1} из ${TOTAL_PRESENTATION_SLIDES}</span>
            <button type="button" class="pres-btn-icon is-primary" data-pres-next ${isLast ? "disabled" : ""} aria-label="Следующий слайд">→</button>
          </div>

          <div class="pres-dots" aria-label="Слайды">
            ${Array.from({ length: TOTAL_PRESENTATION_SLIDES }, (_, i) =>
              `<button type="button" class="pres-dot${i === safeIdx ? " is-active" : ""}" data-pres-dot="${i}" aria-label="Слайд ${i + 1}"></button>`,
            ).join("")}
          </div>

          <div class="pres-nav-right">
            <button type="button" class="pres-btn-text" data-pres-fullscreen>${isFullscreen ? "Обычный режим (F)" : "На весь экран (F)"}</button>
            <button type="button" class="pres-btn-text" data-pres-close>🏠 В меню (Esc)</button>
          </div>
        </footer>
      </div>
    </div>
  `;
}
