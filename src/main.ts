import "./styles.css";
import { isScreen, renderApp, type Screen } from "./ui/app";
import { createStationState, handleGameAction, handleStationAction, handleStationSubmit, withActiveStation, withConstructionChoice, type StationState } from "./ui/stations.ts";

const root = document.querySelector<HTMLElement>("#app");

if (!root) {
  throw new Error("Не найден корневой элемент приложения #app.");
}

const appRoot: HTMLElement = root;
let currentScreen: Screen = "mission";
let stations: StationState = createStationState();

function render(): void {
  appRoot.innerHTML = renderApp(currentScreen, stations);
}

appRoot.addEventListener("submit", (event: SubmitEvent) => {
  if (!(event.target instanceof HTMLFormElement) || !event.target.matches("[data-station-form]")) return;
  event.preventDefault();
  stations = handleStationSubmit(stations, event.target);
  render();
});

appRoot.addEventListener("change", (event: Event) => {
  if (!(event.target instanceof HTMLSelectElement) || !event.target.matches("[data-construction-choice]")) return;
  stations = withConstructionChoice(stations, event.target.value);
  render();
});

appRoot.addEventListener("click", (event: MouseEvent) => {
  if (!(event.target instanceof Element)) return;

  const gameAction = event.target.closest<HTMLElement>("[data-game-action]")?.dataset.gameAction;
  if (gameAction) {
    const previousCycle = stations.colony.completedCycles;
    stations = handleGameAction(stations, gameAction);
    if (gameAction === "restart-mission") currentScreen = "mission";
    else if (gameAction === "apply-cycle" && stations.colony.completedCycles > previousCycle) currentScreen = "result";
    render();
    return;
  }

  const stationAction = event.target.closest<HTMLElement>("[data-station-action]")?.dataset.stationAction;
  if (stationAction) {
    stations = handleStationAction(stations, stationAction);
    render();
    return;
  }

  const stationTab = event.target.closest<HTMLElement>("[data-station]")?.dataset.station;
  if (stationTab) {
    stations = withActiveStation(stations, stationTab);
    render();
    return;
  }

  const navigationButton = event.target.closest<HTMLElement>("[data-screen]");
  const requestedScreen = navigationButton?.dataset.screen;

  if (!requestedScreen || !isScreen(requestedScreen)) return;
  if (navigationButton instanceof HTMLAnchorElement) event.preventDefault();

  currentScreen = requestedScreen;
  render();
  document.querySelector<HTMLElement>("main")?.focus();
});

render();
