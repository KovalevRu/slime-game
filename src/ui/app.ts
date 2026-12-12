export type Screen = "mission" | "cycle" | "result";

import { renderStations, type StationState } from "./stations.ts";
import { getMissionStatus } from "../domain/model.ts";

const screens: readonly Screen[] = ["mission", "cycle", "result"];

export function isScreen(value: string): value is Screen {
  return screens.some((screen) => screen === value);
}

const navigationLabels: Record<Screen, string> = {
  mission: "Миссия",
  cycle: "Игровой цикл",
  result: "Результат",
};

function navigation(activeScreen: Screen): string {
  return screens
    .map((screen, index) => {
      const active = screen === activeScreen;
      return `
        <button class="nav-link${active ? " is-active" : ""}" type="button"
          data-screen="${screen}" aria-current="${active ? "page" : "false"}">
          <span class="nav-index">0${index + 1}</span>
          <span>${navigationLabels[screen]}</span>
        </button>`;
    })
    .join("");
}

function resource(label: string, value: string, icon: string, tone: string): string {
  return `
    <div class="resource-item">
      <span class="resource-icon ${tone}" aria-hidden="true">${icon}</span>
      <span class="resource-copy"><span class="resource-label">${label}</span>
      <strong>${value}</strong></span>
    </div>`;
}

function displayNumber(value: number): string {
  return value.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
}

function resourcePanel(state: StationState): string {
  const { colony } = state;
  return `
    <section class="resource-panel" aria-labelledby="resources-title">
      <div class="section-heading">
        <div><p class="eyebrow">СОСТОЯНИЕ КОЛОНИИ</p><h2 id="resources-title">Запасы</h2></div>
        <span class="cycle-chip">ЦИКЛ ${colony.completedCycles}/${2}</span>
      </div>
      <div class="resource-list">
        ${resource("Еда", displayNumber(colony.resources.food), "F", "tone-food")}
        ${resource("Вода", displayNumber(colony.resources.water), "W", "tone-water")}
        ${resource("Руда", displayNumber(colony.resources.ore), "O", "tone-ore")}
        ${resource("Комплекты", displayNumber(colony.resources.kits), "K", "tone-kit")}
        ${resource("Топливо", displayNumber(colony.resources.fuel), "B", "tone-fuel")}
      </div>
      <div class="colony-status">
        <div><span>Жители</span><strong>${colony.residents}</strong></div>
        <div><span>Устойчивость</span><strong>${displayNumber(colony.stability)} <small>/ 10</small></strong></div>
      </div>
      <p class="panel-note">Очки развития: ${colony.developmentPoints} · построек: ${Object.values(colony.buildings).filter(Boolean).length}</p>
    </section>`;
}

function baseMap(): string {
  return `
    <svg class="base-map" viewBox="0 0 640 300" role="img" aria-labelledby="map-title map-desc">
      <title id="map-title">Схема базы Space Colony</title>
      <desc id="map-desc">Командный центр соединён с реактором, фермой, заводом и жилым модулем.</desc>
      <defs>
        <linearGradient id="planet-glow" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stop-color="#1e3944"/><stop offset="1" stop-color="#13232e"/>
        </linearGradient>
      </defs>
      <ellipse cx="320" cy="150" rx="292" ry="125" fill="url(#planet-glow)" stroke="#29414c" />
      <path d="M124 153H245M395 153H515M320 99V76M320 207V232" class="map-link" />
      <circle cx="320" cy="153" r="53" class="map-node map-command" />
      <circle cx="124" cy="153" r="38" class="map-node map-reactor" />
      <circle cx="515" cy="153" r="38" class="map-node map-farm" />
      <circle cx="320" cy="76" r="29" class="map-node map-factory" />
      <circle cx="320" cy="232" r="29" class="map-node map-habitat" />
      <text x="320" y="149" class="map-label" text-anchor="middle">ЦЕНТР</text>
      <text x="320" y="166" class="map-caption" text-anchor="middle">колонии</text>
      <text x="124" y="207" class="map-caption" text-anchor="middle">реактор</text>
      <text x="515" y="207" class="map-caption" text-anchor="middle">ферма</text>
      <text x="320" y="36" class="map-caption" text-anchor="middle">завод</text>
      <text x="320" y="283" class="map-caption" text-anchor="middle">жилой модуль</text>
      <text x="124" y="159" class="map-symbol" text-anchor="middle">⚡</text>
      <text x="515" y="159" class="map-symbol" text-anchor="middle">✦</text>
      <text x="320" y="83" class="map-symbol map-symbol-small" text-anchor="middle">⌁</text>
      <text x="320" y="239" class="map-symbol map-symbol-small" text-anchor="middle">⌂</text>
    </svg>`;
}

function missionScreen(): string {
  return `
    <section class="page-intro">
      <p class="eyebrow">МИССИЯ 01 · ПОДГОТОВКА К ПОСАДКЕ</p>
      <h1>Удержите колонию<br /><span>и подготовьте её к росту.</span></h1>
      <p class="intro-copy">Настройте реактор, распределите энергию, запустите производство и решите, какой модуль построить. Изменения перейдут в следующий цикл.</p>
      <button class="primary-button" type="button" data-screen="cycle">
        Перейти к циклу <span aria-hidden="true">→</span>
      </button>
    </section>
    <section class="panel map-panel" aria-labelledby="map-heading">
      <div class="section-heading">
        <div><p class="eyebrow">ПЛАН БАЗЫ</p><h2 id="map-heading">Схема колонии</h2></div>
        <span class="status-pill"><span class="status-dot"></span> СИСТЕМЫ ОЖИДАЮТ</span>
      </div>
      ${baseMap()}
      <p class="panel-note">Схема показывает базовую инфраструктуру. Улучшения появятся в следующих этапах разработки.</p>
    </section>
    <section class="method-strip" aria-label="Порядок работы в цикле">
      <div><span>01</span><strong>Реактор</strong><small>метод ломаных</small></div>
      <b aria-hidden="true">→</b>
      <div><span>02</span><strong>Энергия</strong><small>множители Лагранжа</small></div>
      <b aria-hidden="true">→</b>
      <div><span>03</span><strong>Производство</strong><small>симплекс-метод</small></div>
      <b aria-hidden="true">→</b>
      <div><span>04</span><strong>Развитие</strong><small>динамическое программирование</small></div>
    </section>`;
}

function cycleScreen(stations: StationState): string {
  return renderStations(stations);
}

function resultScreen(state: StationState): string {
  if (state.lastResult) {
    const status = getMissionStatus(state.colony);
    const ledger = state.lastResult.resourceLedger;
    const lossReasons = {
      "food-depleted": "не хватило еды",
      "fuel-depleted": "исчерпано топливо",
      "stability-too-low": "устойчивость упала ниже минимума",
      "reactor-infeasible": "недостаточно топлива для минимальной мощности реактора",
      "development-target-missed": "не набрано нужное число очков развития",
      "development-target-reached": "цель развития достигнута",
    } as const;
    const entries = ledger ? (Object.entries(ledger) as Array<[keyof typeof ledger, (typeof ledger)[keyof typeof ledger]]>).map(([id, entry]) => `<div><span>${{ food: "Еда", water: "Вода", ore: "Руда", kits: "Комплекты", fuel: "Топливо" }[id]}</span><strong>${displayNumber(entry.before)} → ${displayNumber(entry.after)}</strong><small>+${displayNumber(entry.added)} / −${displayNumber(entry.spent)}</small></div>`).join("") : "";
    const endMessage = status.kind === "won" ? "Миссия выполнена: колония выжила и цель развития достигнута." : status.kind === "lost" ? `Миссия окончена: ${status.reason ? lossReasons[status.reason] : "условия миссии не выполнены"}.` : "Колония пережила цикл. Новое состояние уже используется на станциях следующего цикла.";
    return `<section class="page-intro compact-intro"><p class="eyebrow">ОТЧЁТ · ЦИКЛ ${state.lastResult.cycleNumber}</p><h1>Последствия решений</h1><p class="intro-copy">${endMessage}</p></section><section class="panel cycle-report"><div class="report-summary"><div><span>Устойчивость</span><strong>${displayNumber(state.lastResult.stabilityBefore)} → ${displayNumber(state.lastResult.stabilityAfter)}</strong></div><div><span>Очки развития</span><strong>+${state.lastResult.developmentPointsGained} · всего ${state.colony.developmentPoints}</strong></div><div><span>Статус миссии</span><strong>${status.kind === "won" ? "ПОБЕДА" : status.kind === "lost" ? "ЗАВЕРШЕНА" : "ПРОДОЛЖАЕТСЯ"}</strong></div></div><div class="ledger-grid">${entries}</div><div class="report-buildings"><span>Постройки:</span> ${Object.entries(state.colony.buildings).filter(([, built]) => built).map(([id]) => ({ greenhouse: "Теплица", waterPurifier: "Водоочиститель", drill: "Буровая", workshop: "Мастерская" }[id as "greenhouse" | "waterPurifier" | "drill" | "workshop"])).join(" · ") || "нет"}</div><div class="cycle-review-actions">${status.kind === "ongoing" ? `<button type="button" class="primary-button" data-screen="cycle">Перейти к циклу ${state.colony.completedCycles + 1} →</button>` : `<button type="button" class="secondary-button" data-game-action="restart-mission">Начать новую миссию</button>`}</div></section>`;
  }
  return `
    <section class="page-intro compact-intro">
      <p class="eyebrow">ОТЧЁТ МИССИИ</p>
      <h1>Результат цикла</h1>
      <p class="intro-copy">После прохождения миссии здесь появятся изменения запасов, состояние колонии и набранные очки развития.</p>
    </section>
    <section class="panel empty-result">
      <div class="result-orbit" aria-hidden="true"><span>SC</span></div>
      <p class="eyebrow">ПОКА НЕТ ДАННЫХ</p>
      <h2>Миссия ещё не запущена</h2>
      <p>Запустите миссию и пройдите станции оптимизации, чтобы сформировать отчёт о последствиях решений.</p>
      <button class="secondary-button" type="button" data-screen="mission">Вернуться к миссии</button>
    </section>`;
}

const screenContent: Record<Screen, () => string> = {
  mission: missionScreen,
  cycle: () => "",
  result: () => "",
};

export function renderApp(activeScreen: Screen, stations: StationState): string {
  return `
    <div class="app-shell">
      <aside class="sidebar">
        <a class="brand" href="#mission" data-screen="mission" aria-label="Space Colony — на главную">
          <span class="brand-mark" aria-hidden="true"><span></span><span></span><span></span></span>
          <span><strong>SPACE</strong><small>COLONY</small></span>
        </a>
        <div class="sidebar-label">КОМАНДНЫЙ ЦЕНТР</div>
        <nav class="main-nav" aria-label="Основная навигация">${navigation(activeScreen)}</nav>
        <a class="user-guide-link" href="./guide.html" target="_blank" rel="noreferrer">Как играть <span aria-hidden="true">↗</span></a>
        ${resourcePanel(stations)}
        <div class="sidebar-footer"><span class="online-dot"></span> ПРОТОТИП · ЭТАП 6</div>
      </aside>
      <main class="main-content" tabindex="-1">
        <header class="topbar">
          <div><span class="breadcrumb">SPACE COLONY</span><span class="breadcrumb-separator">/</span><span>${navigationLabels[activeScreen]}</span></div>
          <div class="cycle-progress"><span>МИССИЯ</span><strong>${String(stations.colony.completedCycles).padStart(2, "0")} <small>/ 02</small></strong></div>
        </header>
        <div class="screen-content">${activeScreen === "cycle" ? cycleScreen(stations) : activeScreen === "result" ? resultScreen(stations) : screenContent[activeScreen]()}</div>
      </main>
    </div>`;
}
