import { getMissionStatus } from "../domain/model.ts";
import { createGameSession, getSessionConfig, type GameSession, type ReportTotals, type ShiftHistoryEntry } from "./session.ts";
import type { GridState } from "../domain/types.ts";

const STORAGE_KEY = "slime-game.endurance.v1";

interface EnduranceCheckpoint {
  seed: number;
  state: GridState;
  history: ShiftHistoryEntry[];
  reportTotals: ReportTotals;
}

export function loadEnduranceCheckpoint(storage: Pick<Storage, "getItem">): GameSession | null {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const checkpoint = JSON.parse(raw) as Partial<EnduranceCheckpoint> | null;
    const state = checkpoint?.state;
    const totals = checkpoint?.reportTotals;
    if (
      !state || !Number.isSafeInteger(state.completedShifts) || state.completedShifts < 0 ||
      !Number.isInteger(checkpoint.seed) || !state.assets?.switches || !Array.isArray(state.casualties) ||
      !Array.isArray(checkpoint.history) || !totals?.stationSums ||
      !Number.isFinite(totals.efficiencySum) || !Number.isSafeInteger(totals.evaluatedShifts) || totals.evaluatedShifts < 0 ||
      ![totals.stationSums.diesel, totals.stationSums.lagrange, totals.stationSums.simplex, totals.stationSums.dp].every(Number.isFinite) ||
      !checkpoint.history.every((entry) => Array.isArray(entry?.diffs) && Array.isArray(entry.auditTrail) &&
        Array.isArray(entry.result?.causalNotes) && Array.isArray(entry.result.timeline) && Array.isArray(entry.result.accidents)) ||
      ![state.fuel, state.water, state.metal, state.components, state.cable, state.parts, state.comfort,
        state.batteryCharge, state.batteryCapacity, state.resilienceScore].every(Number.isFinite)
    ) return null;
    const session = createGameSession({
      seed: checkpoint.seed,
      state,
      history: checkpoint.history.slice(-6),
      reportTotals: totals,
      shiftDiffs: checkpoint.history.at(-1)?.diffs,
    });
    return getMissionStatus(state, getSessionConfig(session)).kind === "ongoing" ? session : null;
  } catch {
    return null;
  }
}

export function saveEnduranceCheckpoint(storage: Pick<Storage, "setItem" | "removeItem">, session: GameSession | null): void {
  try {
    const config = session && getSessionConfig(session);
    if (!session || !config?.endurance || getMissionStatus(session.state, config).kind !== "ongoing") {
      storage.removeItem(STORAGE_KEY);
      return;
    }
    const checkpoint: EnduranceCheckpoint = {
      seed: config.endurance.seed,
      state: session.state,
      history: session.history,
      reportTotals: session.reportTotals,
    };
    storage.setItem(STORAGE_KEY, JSON.stringify(checkpoint));
  } catch {
    // The active run can continue when browser storage is unavailable or full.
  }
}
