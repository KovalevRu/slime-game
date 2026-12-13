import "./grid.css";

const sites = [
  ["Дизельная станция", 84, 55, "Топливо 1,4"],
  ["Солнечные панели", 84, 158, "Прогноз 1,5"],
  ["Аккумулятор", 84, 260, "Заряд 0,5 из 1,5"],
  ["Подстанция", 260, 158, "Шины исправны"],
  ["Жилой сектор", 430, 55, "Основная линия исправна"],
  ["Водяная станция", 430, 158, "Запас воды 3"],
  ["Мастерская", 430, 260, "Готова к работе"],
  ["Два жилых блока", 620, 55, "Обрыв ответвления"],
  ["Склад", 620, 260, "Металл 6 · компоненты 6"],
] as const;
const pages = ["Миссия", "Смена", "Итоги"] as const;
type Page = typeof pages[number];
let page: Page = "Миссия";
let selected = 7;
const root = document.querySelector<HTMLElement>("#app")!;
function render() {
  const site = sites[selected]!;
  root.innerHTML = `<header><strong>Последняя линия</strong><nav aria-label="Экраны">${pages.map(p => `<button aria-current="${page === p ? "page" : "false"}" data-page="${p}">${p}</button>`).join("")}</nav></header>
  <main><h1>${page === "Миссия" ? "После шторма" : page === "Смена" ? "Первая смена" : "Итоги миссии"}</h1>
  <p>${page === "Миссия" ? "Верните питание двум жилым блокам за две смены. Сохраните не менее 1,5 воды и 3 единиц комфорта." : page === "Смена" ? "Осмотрите повреждение и запасы перед распределением энергии." : "Отчёт появится после подтверждения смены."}</p>
  <section class="stocks" aria-label="Состояние посёлка">${["Смена 1 / 2","Топливо 1,4","Вода 3","Заряд 0,5 / 1,5","Комфорт 5 / 5"].map(s=>`<span>${s}</span>`).join("")}</section>
  <div class="layout"><section class="network"><h2>Сеть посёлка</h2><div class="scroll"><svg viewBox="0 0 710 324" aria-label="Схема энергосети">
  <g fill="none" stroke="#62b9ab" stroke-width="4"><path d="M84 55 H180 V158 H260 M84 158 H260 M84 260 H180 V158 M260 158 H345 V55 H430 M345 158 H430 M345 158 V260 H430"/></g>
  <path d="M430 55 H620" fill="none" stroke="#ffac79" stroke-width="4" stroke-dasharray="8 6"/>
  ${sites.map(([name,x,y],i)=>`<g transform="translate(${x} ${y})" class="site ${selected===i?"selected":""}" tabindex="0" role="button" aria-label="${name}" data-site="${i}"><rect x="-72" y="-19" width="144" height="38" rx="6"/><text text-anchor="middle" y="5">${name}</text></g>`).join("")}</svg></div>
  <small>Сплошная линия — исправна · пунктир — обрыв</small></section>
  <aside><h2>${site[0]}</h2><p aria-live="polite">${site[3]}</p><hr><h3>Прогноз солнца</h3><p>Сегодня 1,5 · завтра 0,5</p><p>На складе 6 металла и 6 электронных компонентов.</p></aside></div></main>`;
}
root.addEventListener("click", event => {
  const target = (event.target as Element).closest("[data-site], [data-page]");
  if (!target) return;
  const next = target.getAttribute("data-page");
  if (next && pages.includes(next as Page)) page = next as Page;
  else selected = Number(target.getAttribute("data-site"));
  render();
  root.querySelector<HTMLElement>(next ? `[data-page="${page}"]` : `[data-site="${selected}"]`)?.focus();
});
root.addEventListener("keydown", event => {
  if ((event.key === "Enter" || event.key === " ") && (event.target as Element).matches("[data-site]")) {
    event.preventDefault();
    event.target?.dispatchEvent(new MouseEvent("click", {bubbles:true}));
  }
});
render();
