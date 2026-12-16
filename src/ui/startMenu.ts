export function renderStartMenu(completedShifts: number | null): string {
  return `
    <div class="menu-clean-backdrop">
      <section class="menu-clean-card panel" role="dialog" aria-modal="true" aria-label="Главное меню">
        <div class="menu-clean-top">
          <span class="menu-chip">МЕТОДЫ ОПТИМИЗАЦИИ · ИТМО</span>
          <a class="hud-link" href="./guide.html" target="_blank" rel="noopener">Памятка ↗</a>
        </div>

        <h1 class="menu-clean-title">Последняя линия</h1>
        <p class="menu-clean-sub">
          Восстановите энергосеть после шторма, переживите циклон и водный кризис. Сохраняйте запасы и развивайте посёлок, чтобы продержаться как можно больше смен.
        </p>

        <div class="menu-actions-stack">
          ${completedShifts === null ? "" : `<button type="button" class="primary-button menu-play-btn" data-resume-game>▶ Продолжить со смены ${completedShifts + 1}</button>`}
          <button type="button" class="${completedShifts === null ? "primary-button menu-play-btn" : "secondary-button"}" data-start-game>Начать прохождение</button>
          <div class="menu-secondary-row">
            <button type="button" class="secondary-button" data-open-presentation>📊 Презентация проекта</button>
            <button type="button" class="secondary-button" data-open-tutorial>📘 Обучение</button>
          </div>
        </div>
      </section>
    </div>
  `;
}
