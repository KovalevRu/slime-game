import type { GameSession } from "../app/session.ts";
import { MISSION_PROFILES, MISSION_PROFILE_LIST } from "../domain/mission.ts";

function safe(v: string): string {
  return v.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

export function renderStartMenu(session: GameSession): string {
  const activeProfile = MISSION_PROFILES[session.profileId];
  return `
    <div class="menu-clean-backdrop">
      <section class="menu-clean-card panel" role="dialog" aria-modal="true" aria-label="Главное меню">
        <div class="menu-clean-top">
          <span class="menu-chip">МЕТОДЫ ОПТИМИЗАЦИИ · ИТМО</span>
          <a class="hud-link" href="./guide.html" target="_blank" rel="noopener">Памятка ↗</a>
        </div>

        <h1 class="menu-clean-title">Последняя линия</h1>
        <p class="menu-clean-sub">
          Диспетчерский симулятор энергосети автономного посёлка: решайте задачи Пиявского–Шуберта, ККТ, симплекса и Беллмана вручную.
        </p>

        <div class="menu-scenario-picker">
          <div class="menu-scenario-tabs" role="group" aria-label="Сценарий миссии">
            ${MISSION_PROFILE_LIST.map((pid) => {
              const prof = MISSION_PROFILES[pid];
              const active = session.profileId === pid;
              return `<button type="button" class="menu-scen-tab${active ? " is-selected" : ""}" data-select-profile="${pid}">
                ${safe(prof.name)}
              </button>`;
            }).join("")}
          </div>
          <p class="menu-scenario-desc">${safe(activeProfile.subtitle ?? "")}</p>
        </div>

        <div class="menu-actions-stack">
          <button type="button" class="primary-button menu-play-btn" data-start-game>▶ Начать игру</button>
          <div class="menu-secondary-row">
            <button type="button" class="secondary-button" data-open-presentation>📊 Презентация проекта</button>
            <button type="button" class="secondary-button" data-open-tutorial>📘 Обучение</button>
          </div>
        </div>
      </section>
    </div>
  `;
}
