import { dieselCost, getLowerEnvelopeAt } from "../algorithms/index.ts";
import { isAudioMuted } from "../audio/sfx.ts";
import { MISSION_CONFIG, getShiftEvent } from "../domain/mission.ts";
import { getBatteryRateLimit, getDieselInterval, getEnergyCaps, getSolarEnergy } from "../domain/model.ts";
import type { LineSwitchId, RecoveryAction } from "../domain/types.ts";
import {
  canAffordUpgrade,
  getLiveAllocation,
  getLivePowerSupply,
  getOptimalCraftBatch,
  type BatteryMode,
  type CraftFocus,
  type LiveGame,
} from "../game/engine.ts";
import { getAverageVillageHappiness } from "../world/simulation.ts";
import type { WorldState } from "../world/types.ts";

export type LiveModal = "diesel" | "substation" | "workshop" | "depot" | null;

function fmt(v: number, digits = 2): string {
  return v.toFixed(digits).replace(".", ",");
}

function safe(v: string): string {
  return v.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function renderLiveHud(game: LiveGame, world: WorldState): string {
  if (
    game.phase === "start" ||
    game.phase === "funeral_fade" ||
    game.phase === "funeral" ||
    game.phase === "next_chapter"
  ) {
    return "";
  }
  const { state } = game;
  const event = getShiftEvent(Math.min(state.completedShifts, MISSION_CONFIG.totalShifts - 1));
  const { allocation, totalDemand, totalSupply, overloaded } = getLiveAllocation(game);
  const happy = getAverageVillageHappiness(world);
  const muted = isAudioMuted();

  const dieselQuiet = dieselCost(game.dieselLoad) <= 0.24 && game.liveFuel > 0.05;
  const hasRepairMats = !state.assets.branchDamaged || (game.liveCable >= 1 && game.liveParts >= 0.5);
  const branchGood = !state.assets.branchDamaged && game.switches.branch && game.switches.residential;
  const waterGood = game.liveWater >= 1.5 && allocation.residential >= 3 && !overloaded;
  const aliveCount = world.npcs.filter((n) => n.alive).length;
  const bugsCount = world.bugs.length;
  const playerHp = Math.round(world.player.hp);

  const selectedNpc = world.selectedNpcId
    ? world.npcs.find((n) => n.id === world.selectedNpcId) ?? null
    : null;

  const activityNames: Record<string, string> = {
    working: "Работает на участке",
    eating: "Ест в столовой",
    hauling: "Носит материалы",
    resting: "Отдыхает дома",
    freezing: "Мёрзнет без света",
  };

  return `
    <div class="hud-top-stack">
    <header class="hud-top">
      <div class="hud-brand">
        <span class="brand-dot" aria-hidden="true"></span>
        <div>
          <strong>Последняя линия</strong>
          <small>${safe(event.title)} · ⏱ ${formatClock(game.shiftTimeLeft)}</small>
        </div>
      </div>

      <div class="hud-stocks" aria-label="Показатели сети">
        <span class="hud-pill ${playerHp <= 35 ? "is-danger" : playerHp >= 75 ? "is-ok" : "is-warn"}"><b>❤️ ХП</b> ${playerHp}/100</span>
        <span class="hud-pill ${world.player.hasSword ? "is-ok" : bugsCount > 0 ? "is-danger" : ""}"><b>⚔️ Меч</b> ${world.player.hasSword ? "В руках" : "У Мастерской"}</span>
        <span class="hud-pill ${aliveCount < world.npcs.length ? "is-danger" : "is-ok"}"><b>Жители</b> ${aliveCount}/${world.npcs.length}</span>
        ${bugsCount > 0 ? `<span class="hud-pill is-danger"><b>🐛 Жуки</b> ${bugsCount}</span>` : ""}
        <span class="hud-pill ${game.liveFuel < 0.25 ? "is-danger" : ""}"><b>Топливо</b> ${fmt(game.liveFuel)}</span>
        <span class="hud-pill ${game.liveWater < 1.5 ? "is-danger" : "is-ok"}"><b>Вода</b> ${fmt(game.liveWater)}</span>
        <span class="hud-pill"><b>Батарея</b> ${fmt(game.liveBattery)}/${fmt(state.batteryCapacity, 1)}</span>
        <span class="hud-pill ${overloaded ? "is-danger" : "is-ok"}"><b>Сеть</b> ${fmt(totalDemand)}/${fmt(totalSupply)} кВт</span>
        <span class="hud-pill ${happy >= 70 ? "is-ok" : happy < 45 ? "is-danger" : "is-warn"}"><b>Счастье</b> ${happy}%</span>
        <span class="hud-pill"><b>Каб/Зап</b> ${fmt(game.liveCable, 1)} / ${fmt(game.liveParts, 1)}</span>
        <span class="hud-pill ${state.assets.branchDamaged ? "is-danger" : branchGood ? "is-ok" : "is-warn"}">
          <b>Б1–Б2</b> ${state.assets.branchDamaged ? "Обрыв" : branchGood ? "Свет!" : "Выкл"}
        </span>
      </div>

      <div class="hud-actions">
        <button type="button" class="hud-btn" data-toggle-mute>${muted ? "🔇 Звук выкл" : "🔊 Звук"}</button>
        ${game.phase === "playing" ? `<button type="button" class="hud-btn hud-btn-accent" data-finish-shift>Завершить смену ▸</button>` : ""}
        <button type="button" class="hud-btn" data-restart-game>Заново</button>
      </div>
    </header>

    ${
      game.phase === "playing"
        ? `
      <aside class="quest-tracker" aria-label="Задачи смены">
        <div class="quest-title">ЗАДАЧИ СМЕНЫ ${state.completedShifts + 1}</div>
        <div class="quest-item ${dieselQuiet ? "is-done" : ""}">${dieselQuiet ? "✓" : "○"} Настроить тихие обороты дизеля</div>
        <div class="quest-item ${hasRepairMats ? "is-done" : ""}">${hasRepairMats ? "✓" : "○"} Выпустить кабель (1) и запч. (0,5)</div>
        <div class="quest-item ${branchGood ? "is-done" : ""}">${branchGood ? "✓" : "○"} Починить и включить линию Б1–Б2</div>
        <div class="quest-item ${waterGood ? "is-done" : ""}">${waterGood ? "✓" : "○"} Вода ≥ 1,5 · Дом ≥ 3 (${fmt(allocation.residential)})</div>
        ${world.player.carrying === "cable" ? `<div class="quest-carry">🔧 В руках: катушка кабеля → к опоре Б1–Б2!</div>` : ""}
        ${world.hazard ? `<div class="quest-alert">🔥 Срочно к «${safe(world.hazard.title)}» (${Math.ceil(world.hazard.timer)}с)!</div>` : ""}
        ${
          bugsCount > 0
            ? `<div class="quest-alert">${
                world.player.hasSword
                  ? `⚔️ ЖУКИ АТАКУЮТ (${bugsCount})! Жми [Пробел] и руби!`
                  : `🚨 ТРЕВОГА! ЖУКИ (${bugsCount}) НАПАЛИ НА ПОСЁЛОК! БЕГИ В МАСТЕРСКУЮ ЗА МЕЧОМ!`
              }</div>`
            : ""
        }
      </aside>
    </div>

      <div class="hud-bottom">
        <div class="hud-tasks">
          <button type="button" class="task-pill" data-open-console="diesel">⚙ Дизель</button>
          <button type="button" class="task-pill" data-open-console="substation">⚡ Подстанция</button>
          <button type="button" class="task-pill" data-open-console="workshop">🔧 Мастерская</button>
          <button type="button" class="task-pill" data-open-console="depot">📋 Штаб / Прогноз</button>
        </div>

        <div class="hud-controls-hint">
          <span><b>WASD / Клик</b> — бегать</span>
          <span><b>E</b> — чинить / тушить / кормить / пульт</span>
          <span><b>Пробел / F</b> — удар мечом</span>
          <span><b>Esc</b> — закрыть</span>
        </div>
      </div>

      ${
        selectedNpc
          ? `<div class="villager-card">
              <div class="villager-card-head">
                <strong>${safe(selectedNpc.name)}</strong>
                <button type="button" class="icon-close" data-close-villager aria-label="Закрыть карточку">✕</button>
              </div>
              <div class="villager-bars">
                <span><b>Работа:</b> ${safe(selectedNpc.jobTitle)}</span>
                <span><b>Здоровье:</b> ${selectedNpc.alive ? `${Math.round(selectedNpc.hp)}/100` : "☠ Погиб(ла)"}</span>
                <span><b>Сейчас:</b> ${selectedNpc.alive ? activityNames[selectedNpc.activity] ?? selectedNpc.activity : "Убит жуками"}</span>
                <span><b>Сытость:</b> ${Math.round(selectedNpc.hunger)}%</span>
                <span><b>Счастье:</b> ${selectedNpc.happiness}%</span>
                <span style="color:#e5cfa0;margin-top:4px;font-family:inherit;font-style:italic;">«${safe(selectedNpc.rumor)}»</span>
              </div>
            </div>`
          : ""
      }
    `
        : `</div>`
    }
  `;
}

function renderDieselConsole(game: LiveGame): string {
  const interval = getDieselInterval({ ...game.state, fuel: game.liveFuel });
  const hi = Math.max(0.05, interval.maximum);
  const curX = Math.min(hi, game.dieselLoad);
  const wear = dieselCost(curX);
  const { totalSupply } = getLivePowerSupply(game);

  const plotPoints = Array.from({ length: 61 }, (_, i) => {
    const x = (hi * i) / 60;
    return {
      x,
      c: dieselCost(x),
      l: game.dieselSession.samples.length > 0 ? getLowerEnvelopeAt(game.dieselSession.samples, game.dieselSession.lipschitzBound, x) : dieselCost(x),
    };
  });
  const vals = plotPoints.flatMap((p) => [p.c, p.l]);
  const minY = Math.min(...vals);
  const spanY = Math.max(0.05, Math.max(...vals) - minY);
  const px = (x: number) => 30 + (x / hi) * 580;
  const py = (y: number) => 138 - ((y - minY) / spanY) * 106;
  const lowerPath = plotPoints.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)},${py(p.l).toFixed(1)}`).join(" ");
  const curvePath = game.dieselSession.status === "converged"
    ? `<path d="${plotPoints.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)},${py(p.c).toFixed(1)}`).join(" ")}" fill="none" stroke="#8ab072" stroke-width="2.2" />`
    : "";

  const rate = getBatteryRateLimit(game.state);
  const batModes: Array<{ mode: BatteryMode; label: string }> = [
    { mode: "discharge", label: `Подпитать (+${fmt(rate)})` },
    { mode: "reserve", label: "В резерве (0)" },
    { mode: "charge", label: `Заряжать (−${fmt(rate)})` },
  ];

  return `
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>Дизель-турбина и аккумулятор · Итого подача: ${fmt(totalSupply)} кВт</strong>
        <p>Двигай рычаг оборотов или кликай по графику, чтобы прослушать вибрацию. В тихом «провале» огибающей (метод ломаных) двигатель не перегревается и бережёт топливо!</p>
      </div>

      <div class="subcard pressure-console">
        <div class="subcard-head">
          <strong>Газ турбины: x = ${curX.toFixed(2)}</strong>
          <span class="${wear > 0.28 ? "text-danger" : "text-ok"}">
            Вибрация: ${wear.toFixed(3)} ${wear > 0.28 ? "(ПЕРЕГРЕВ!)" : "(тихо)"} · Нагрев ${Math.round(game.dieselHeat)}%
          </span>
        </div>
        <div class="wheel-row">
          <input type="range" min="0" max="${hi.toFixed(2)}" step="0.01" value="${curX.toFixed(2)}" data-live-rpm />
          ${game.dieselSession.nextPoint !== null && game.dieselSession.status !== "converged" ? `<button type="button" class="chip-button is-recommended" data-live-probe="${game.dieselSession.nextPoint.toFixed(4)}">★ Прослушать провал (${game.dieselSession.nextPoint.toFixed(2)})</button>` : ""}
        </div>
      </div>

      <svg class="lesson-plot" data-live-diesel-plot data-hi="${hi}" viewBox="0 0 640 165" role="img" aria-label="Акустика турбины">
        <path d="M30 138H610M30 22V138" stroke="#5b5344" fill="none" />
        ${curvePath}
        <path d="${lowerPath}" fill="none" stroke="#e2a743" stroke-width="1.8" stroke-dasharray="5 4" />
        <line x1="${px(curX).toFixed(1)}" y1="22" x2="${px(curX).toFixed(1)}" y2="138" stroke="#8ab072" stroke-width="2" />
        ${game.dieselSession.samples.map((s) => `<circle cx="${px(s.x).toFixed(1)}" cy="${py(s.value).toFixed(1)}" r="4.5" fill="#e2a743" />`).join("")}
        <text x="36" y="15" fill="#9bc284" font-size="10">Клик по графику = прослушать обороты</text>
        <text x="450" y="15" fill="#e2a743" font-size="10">Оценка износа (ломаная)</text>
      </svg>

      <div class="subcard">
        <div class="subcard-head">
          <strong>Аккумулятор (${fmt(game.liveBattery)} / ${fmt(game.state.batteryCapacity, 1)})</strong>
          <span>Солнце сейчас даёт +${fmt(getSolarEnergy(game.state))} кВт</span>
        </div>
        <div class="pill-row">
          ${batModes.map((m) => `<button type="button" class="chip-button${game.batteryMode === m.mode ? " is-selected" : ""}" data-live-battery="${m.mode}">${m.label}</button>`).join("")}
        </div>
      </div>
    </div>
  `;
}

function renderSubstationConsole(game: LiveGame): string {
  const caps = getEnergyCaps(game.switches);
  const { allocation, totalDemand, totalSupply, overloaded } = getLiveAllocation(game);

  const switchItems: Array<{ id: LineSwitchId; label: string; locked?: boolean }> = [
    { id: "residential", label: "Жилой квартал" },
    { id: "branch", label: "Блоки Б1–Б2", locked: game.state.assets.branchDamaged },
    { id: "pump", label: "Водонасосная" },
    { id: "workshop", label: "Мастерская" },
  ];

  return `
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>Щиток подстанции · Подача ${fmt(totalSupply)} кВт</strong>
        <p>Крути клапан давления сети <code>λ</code>: нагрузка делится по важности (дома ×5, насос ×4, цех ×3). Если запросить больше подачи — через 4 секунды выбьет автоматы взрывом!</p>
      </div>

      <div class="subcard">
        <div class="subcard-head"><strong>Рубильники линий</strong><span>${game.state.assets.branchDamaged ? "Б1–Б2 оборваны — принеси кабель к опоре" : "Все линии готовы"}</span></div>
        <div class="switch-grid">
          ${switchItems
            .map((item) => {
              const on = !item.locked && game.switches[item.id];
              return `<button type="button" class="switch-tile ${item.locked ? "is-locked" : on ? "is-on" : "is-off"}" data-live-switch="${item.id}" ${item.locked ? "aria-disabled=\"true\"" : ""}>
                <strong>${item.label}</strong>
                <small>${item.locked ? "ОБРЫВ" : on ? "ВКЛ" : "ВЫКЛ"}</small>
              </button>`;
            })
            .join("")}
        </div>
      </div>

      <div class="subcard pressure-console">
        <div class="subcard-head">
          <strong>Клапан давления λ = ${game.pressureLambda.toFixed(2)}</strong>
          <span class="${overloaded ? "text-danger" : "text-ok"}">
            Отбор: ${fmt(totalDemand)} / ${fmt(totalSupply)} кВт ${overloaded ? "⚠️ ПЕРЕГРУЗКА!" : ""}
          </span>
        </div>
        <div class="wheel-row">
          <button type="button" class="chip-button" data-live-lam-step="-0.05">−0,05</button>
          <input type="range" min="0.45" max="2.80" step="0.01" value="${game.pressureLambda.toFixed(2)}" data-live-lam />
          <button type="button" class="chip-button" data-live-lam-step="0.05">+0,05</button>
        </div>
        <div class="meter-grid">
          <div class="meter-row">
            <span>Дома (×5 · нужно ≥3)</span>
            <div class="meter-bar"><div class="meter-fill${allocation.residential < 3 && caps.residential > 0 ? " is-low" : ""}" style="width:${(allocation.residential / 5) * 100}%"></div></div>
            <strong>${allocation.residential.toFixed(2)} / ${caps.residential}</strong>
          </div>
          <div class="meter-row">
            <span>Насос (×4 · качает воду)</span>
            <div class="meter-bar"><div class="meter-fill" style="width:${(allocation.pump / 4) * 100}%"></div></div>
            <strong>${allocation.pump.toFixed(2)} / ${caps.pump}</strong>
          </div>
          <div class="meter-row">
            <span>Мастерская (×3 · станки)</span>
            <div class="meter-bar"><div class="meter-fill" style="width:${(allocation.workshop / 3) * 100}%"></div></div>
            <strong>${allocation.workshop.toFixed(2)} / ${caps.workshop}</strong>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderWorkshopConsole(game: LiveGame): string {
  const { allocation } = getLiveAllocation(game);
  const m = game.switches.workshop ? allocation.workshop : 0;
  const batch = getOptimalCraftBatch(game);
  const focuses: Array<{ id: CraftFocus; label: string; desc: string }> = [
    { id: "optimal", label: "Оптимум (симплекс) ★", desc: "Максимум пользы 5c+4p" },
    { id: "cable-heavy", label: "Упор на кабель", desc: "Только катушки" },
    { id: "parts-heavy", label: "Упор на запчасти", desc: "Только детали" },
  ];

  return `
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>Станки мастерской · Энергия цеха: ${fmt(m)} кВт</strong>
        <p>Металла: <b>${fmt(game.liveMetal, 1)}</b> · Чипов: <b>${fmt(game.liveComponents, 1)}</b>. Для починки опоры Б1–Б2 скрафти минимум <b>1 кабель</b> и <b>0,5 запчасти</b>, а затем подбери катушку кабеля во дворе!</p>
      </div>

      <div class="choice-cards">
        ${focuses
          .map(
            (f) => `<button type="button" class="choice-card${game.craftFocus === f.id ? " is-selected" : ""}" data-craft-focus="${f.id}">
              <strong>${f.label}</strong>
              <small>${f.desc}</small>
            </button>`,
          )
          .join("")}
      </div>

      <div class="subcard pressure-console">
        <div class="subcard-head">
          <strong>Партия на выпуск: кабель ${batch.cable.toFixed(2)}, запчасти ${batch.parts.toFixed(2)}</strong>
          <span>Тратит ${fmt(2 * batch.cable + batch.parts, 1)} мет., ${fmt(batch.cable + 2 * batch.parts, 1)} чип.</span>
        </div>
        ${
          game.craftJob
            ? `<div class="success-note">Станки работают (${Math.round(game.craftJob.progress * 100)}%) — закрой окно и жди катушку во дворе!</div>`
            : `<button type="button" class="primary-button" data-start-craft ${!game.switches.workshop || batch.cable + batch.parts < 0.05 ? "disabled" : ""}>
                ${game.switches.workshop ? "Запустить станки (4,5 сек)" : "Линия цеха выключена!"}
              </button>`
        }
      </div>
    </div>
  `;
}

function renderNightBoard(game: LiveGame, isIntermission: boolean): string {
  const candidates = game.dpForecast.initialNode.candidates;
  const optimalAct = game.dpForecast.policy[0]?.action ?? null;
  const labels: Record<string, string> = {
    repair: "Починить линию Б1–Б2",
    inverter: "Усилить инвертор солнца (+0,5)",
    battery: "Расширить батарею (+1,0)",
    wait: "Приберечь материалы",
  };

  return `
    <div class="station-workspace">
      <div class="lesson-context">
        <strong>${isIntermission ? "Ночной привал · Переход ко 2-й смене" : "Штаб · План на конец смены"}</strong>
        <p>Во 2-й смене надвигается густая буря (солнце упадёт до <b>0,5</b>). Спланируй, на что потратить накопленные кабель (${fmt(game.liveCable)}) и запчасти (${fmt(game.liveParts)}) — прогноз Беллмана подскажет шансы дожить до утра.</p>
      </div>

      <div class="choice-cards">
        ${(["repair", "inverter", "battery", null] as RecoveryAction[])
          .map((act) => {
            const key = act ?? "wait";
            const cand = candidates.find((c) => c.action === act);
            const affordable = canAffordUpgrade(game, act);
            const selected = game.selectedNightOrder === act;
            const isBest = act === optimalAct && cand?.value !== null;
            const costText = act
              ? `${MISSION_CONFIG.upgrades[act].cableCost} каб., ${MISSION_CONFIG.upgrades[act].partsCost} запч.`
              : "бесплатно";
            const forecastTag = !cand
              ? "Недоступно / уже выполнено"
              : cand.value === null
                ? "⚠️ Риск провала во 2-й смене"
                : `Надёжность: ${cand.value}${isBest ? " (лучший выбор ★)" : ""}`;

            return `<button type="button" class="choice-card${selected ? " is-selected" : ""}" data-select-night="${key}" ${!affordable ? "disabled" : ""}>
              <strong>${labels[key]}${isBest ? " ★" : ""}</strong>
              <small>Цена: ${costText} ${affordable ? "" : "· не хватает!"}</small>
              <small style="color:${cand?.value === null ? "#e87863" : "#e2a743"};font-weight:700;">${forecastTag}</small>
            </button>`;
          })
          .join("")}
      </div>

      ${
        isIntermission
          ? `<div class="preview-actions">
              <button type="button" class="primary-button" data-commit-intermission>Выйти во 2-ю смену →</button>
            </div>`
          : ""
      }
    </div>
  `;
}

export function getFuneralStage(elapsedSec: number): number {
  if (elapsedSec < 6) return 0;
  if (elapsedSec < 14) return 1;
  if (elapsedSec < 22) return 2;
  if (elapsedSec < 30) return 3;
  return 4;
}

export function renderLiveOverlay(game: LiveGame, modal: LiveModal, world?: WorldState): string {
  if (game.phase === "start") {
    return `
      <div class="start-backdrop">
        <section class="start-card panel" role="dialog" aria-modal="true" aria-label="Стартовый экран">
          <p class="eyebrow">ПОСЛЕДНЯЯ ЛИНИЯ · ПОСЁЛОК ПОСЛЕ ШТОРМА</p>
          <h1>Последняя линия</h1>
          <blockquote class="greeting-quote">«Здравствуйте, пожалуйста, дайте один раз чему то сгореть)»</blockquote>
          <p class="start-desc">
            Веди смену на аварийной подстанции посёлка. Удерживай дизель от перегрева, распределяй нагрузку,
            корми жителей и туши возгорания — иначе после взрыва из разлома полезут жуки.
            Тогда хватай энерго-меч у Мастерской и защищай людей.
          </p>
          <div class="start-hints">
            <span><b>WASD / Клик</b> — движение</span>
            <span><b>E</b> — тушить / чинить / кормить / пульт</span>
            <span><b>Пробел / F</b> — удар мечом</span>
          </div>
          <div class="preview-actions">
            <button type="button" class="primary-button start-btn" data-start-game>Начать игру ▶</button>
          </div>
        </section>
      </div>
    `;
  }

  if (game.phase === "funeral_fade") {
    return `
      <div class="cinema-fade-overlay" aria-hidden="true">
        <div class="cinema-bar-slide cinema-bar-slide-top"></div>
        <div class="cinema-bar-slide cinema-bar-slide-bottom"></div>
      </div>
    `;
  }

  if (game.phase === "funeral") {
    const t = world?.funeralTimer ?? 0;
    const stage = getFuneralStage(t);
    const deadNames = world ? world.npcs.filter((n) => !n.alive).map((n) => n.name) : [];
    const heroDead = world ? world.player.hp <= 0 : false;
    if (heroDead) deadNames.push("Инженер (Вы)");
    const fallenLine =
      deadNames.length > 0 ? `Погибли: ${deadNames.join(", ")}.` : "Посёлок понёс тяжёлую потерю.";

    const captions = [
      "Шторм стих. Остался только холодный дождь над посёлком.",
      "Звучит прощальный горн. Вдоль дороги выросли свежие могилы.",
      "Камера медленно скользит над свечами и именами тех, кого ты не уберёг.",
      "Это ты виновен. Люди погибли из-за тебя.",
      "Это ты виновен. Люди погибли из-за тебя.",
    ];
    const currentCaption = captions[stage] ?? captions[4]!;
    const clockSec = Math.min(34, Math.floor(t));

    return `
      <div class="cinema-backdrop cinema-bw" role="dialog" aria-modal="true" aria-label="Кат-сцена: похороны">
        <div class="cinema-bar cinema-bar-top">
          <span class="cinema-bar-label">МЕМОРИАЛ ПОСЁЛКА · <span data-funeral-clock>${formatClock(clockSec)}</span> / 0:34</span>
          ${stage < 4 ? `<button type="button" class="cinema-skip" data-skip-funeral>К выбору ⏭</button>` : ""}
        </div>
        <div class="cinema-rain" aria-hidden="true"></div>
        <div class="cinema-flyover-spacer"></div>
        <div class="cinema-bar cinema-bar-bottom cinema-subtitles-bar">
          <p class="cinema-sub-line ${stage >= 3 ? "cinema-guilt" : ""}">${safe(currentCaption)}</p>
          ${
            stage >= 4
              ? `<p class="cinema-meta">${safe(fallenLine)}</p>
                 <div class="cinema-choices is-visible">
                   <button type="button" class="cinema-btn cinema-btn-primary" data-next-cutscene>
                     Смириться и начать следующую кат-сцену →
                   </button>
                   <button type="button" class="cinema-btn" data-restart-game>
                     В главное меню
                   </button>
                 </div>`
              : ""
          }
        </div>
      </div>
    `;
  }

  if (game.phase === "next_chapter") {
    return `
      <div class="cinema-backdrop cinema-epilogue" role="dialog" aria-modal="true" aria-label="Следующая кат-сцена">
        <div class="cinema-bar cinema-bar-top"></div>
        <div class="cinema-stage">
          <p class="cinema-eyebrow">СЛЕДУЮЩАЯ КАТ-СЦЕНА · ГЛАВА II</p>
          <h2 class="cinema-title">Пепел и клятва инженера</h2>
          <p class="cinema-line" style="--d: 0.25s">Рассвет едва пробивается сквозь свинцовые тучи над рекой.</p>
          <p class="cinema-line" style="--d: 1.25s">Ты сжимаешь рукоять энерго-меча у остывшей подстанции. Ошибку уже не стереть.</p>
          <p class="cinema-line cinema-meta" style="--d: 2.25s">Остаётся одно: вернуться к щиткам и на этот раз довести смену до конца.</p>
          <div class="cinema-choices" style="--d: 3.0s">
            <button type="button" class="cinema-btn cinema-btn-amber" data-start-fresh-shift>
              Выйти в новую смену ▶
            </button>
            <button type="button" class="cinema-btn" data-restart-game>
              На стартовый экран
            </button>
          </div>
        </div>
        <div class="cinema-bar cinema-bar-bottom"></div>
      </div>
    `;
  }

  if (game.phase === "intermission") {
    return `
      <div class="modal-backdrop">
        <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="Итоги смены 1">
          <header class="modal-header">
            <div>
              <p class="eyebrow">СМЕНА 1 ЗАВЕРШЕНА</p>
              <h2>Ночной штаб перед бурей</h2>
            </div>
          </header>
          <div class="modal-body">
            ${renderNightBoard(game, true)}
          </div>
        </section>
      </div>
    `;
  }

  if (game.phase === "won" || game.phase === "lost") {
    const won = game.phase === "won";
    return `
      <div class="modal-backdrop">
        <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="Финал игры">
          <header class="modal-header">
            <div>
              <p class="eyebrow">ИТОГ МИССИИ «ПОСЛЕ ШТОРМА»</p>
              <h2>${won ? "Победа: свет вернулся во весь посёлок!" : "Поражение: посёлок обесточен"}</h2>
            </div>
          </header>
          <div class="modal-body report-panel">
            <p class="intro-copy">${safe(won ? "Ты удержал дизель, воду, накормил смену, починил оборванную линию и провёл посёлок сквозь шторм!" : game.lossReason ?? "Ресурсы иссякли во время бури.")}</p>
            <div class="report-summary">
              <div><span>Ответвление Б1–Б2</span><strong>${game.state.assets.branchDamaged ? "Обрыв" : "Запитано"}</strong></div>
              <div><span>Вода</span><strong>${fmt(game.liveWater)} (цель ≥ 1,5)</strong></div>
              <div><span>Комфорт</span><strong>${game.state.comfort} / 5</strong></div>
              <div><span>Топливо</span><strong>${fmt(game.liveFuel)}</strong></div>
            </div>
            <div class="preview-actions">
              ${!won && world && world.npcs.some((n) => !n.alive) ? `<button type="button" class="hud-btn" data-go-funeral>Последствия →</button>` : ""}
              <button type="button" class="primary-button" data-restart-game>Сыграть заново</button>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  if (!modal) return "";

  const meta: Record<Exclude<LiveModal, null>, { title: string; sub: string }> = {
    diesel: { title: "Дизель и аккумулятор", sub: "Тень метода ломаных" },
    substation: { title: "Щиток подстанции", sub: "Тень множителей Лагранжа" },
    workshop: { title: "Мастерская", sub: "Тень симплекс-метода" },
    depot: { title: "Штаб и прогноз", sub: "Тень метода Беллмана" },
  };
  const m = meta[modal];
  const body =
    modal === "diesel"
      ? renderDieselConsole(game)
      : modal === "substation"
        ? renderSubstationConsole(game)
        : modal === "workshop"
          ? renderWorkshopConsole(game)
          : renderNightBoard(game, false);

  return `
    <div class="modal-backdrop" data-close-modal>
      <section class="modal-dialog panel" role="dialog" aria-modal="true" aria-label="${m.title}">
        <header class="modal-header">
          <div>
            <p class="eyebrow">${m.sub}</p>
            <h2>${m.title}</h2>
          </div>
          <button type="button" class="icon-close" data-close-modal aria-label="Закрыть окно">✕</button>
        </header>
        <div class="modal-body">${body}</div>
      </section>
    </div>
  `;
}
