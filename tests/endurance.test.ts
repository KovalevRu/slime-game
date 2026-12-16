import assert from "node:assert/strict";
import test from "node:test";
import { optimalShiftOperations, solveGridDpToEnd } from "../src/algorithms/dynamicProgramming.ts";
import { loadEnduranceCheckpoint, saveEnduranceCheckpoint } from "../src/app/checkpoint.ts";
import {
  applySuboptimalDiesel,
  commitShiftSimulation,
  createGameSession,
  getSessionConfig,
  prepareShiftSimulation,
  selectRecoveryAction,
  submitBatteryDelta,
  submitLagrangeDirect,
  submitProductionPlan,
  toggleLineSwitch,
  triggerDynamicSurge,
  type GameSession,
} from "../src/app/session.ts";
import { getEnduranceShiftConfig, isSurgeScheduled } from "../src/domain/events.ts";
import { getEnduranceStage, getShiftEvent } from "../src/domain/mission.ts";
import { getMissionStatus } from "../src/domain/model.ts";
import { renderStartMenu } from "../src/ui/startMenu.ts";

function form(fields: Record<string, number>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, String(value));
  return data;
}

function planShift(session: GameSession): GameSession {
  if (isSurgeScheduled(getSessionConfig(session))) session = triggerDynamicSurge(session).session;
  const config = getSessionConfig(session);
  const operations = optimalShiftOperations(session.state, config);
  assert.ok(operations);
  const plan = solveGridDpToEnd(session.state, config, operations);
  assert.ok(plan.feasible, `Shift ${session.state.completedShifts + 1} has no viable forecast`);
  const action = plan.policy[0]?.action ?? "wait";
  for (const line of ["residential", "branch", "pump", "workshop"] as const) {
    if (session.switches[line] !== operations.switches[line]) session = toggleLineSwitch(session, line);
  }
  session = applySuboptimalDiesel(session, String(operations.dieselLoad));
  session = submitBatteryDelta(session, String(operations.batteryDelta));
  session = submitLagrangeDirect(session, form({ ...operations.energy }));
  session = submitProductionPlan(session, form({ ...operations.production }));
  return selectRecoveryAction(session, action);
}

test("One endurance run crosses all four stages, keeps the village, and receives supplies only once", () => {
  for (const seed of [0, 7, 23, 227]) {
    let session = createGameSession({ seed });
    for (let i = 0; i < 24; i++) {
      const current = planShift(session);
      const prepared = prepareShiftSimulation(current);
      assert.equal(prepared.result.status.kind, "ongoing", `Seed ${seed}, shift ${i + 1}`);
      assert.equal(prepared.result.casualtiesInShift.length, 0);
      session = commitShiftSimulation(current, prepared);
      assert.deepEqual(session.state, prepared.result.nextState);
      assert.equal(session.state.completedShifts, i + 1);
      assert.equal(getSessionConfig(session).endurance?.seed, seed);
      assert.equal(session.state.assets.branchDamaged, false);
      assert.ok(session.state.water <= 5 + 1e-7);
      const fuel = prepared.result.resourceLedger!.fuel;
      assert.ok(Math.abs(fuel.before + fuel.added - fuel.spent - fuel.after) < 1e-7);
      if (i === 1) {
        assert.ok(fuel.added > 0);
        assert.throws(() => commitShiftSimulation(session, prepared), /пересчитайте/);
      } else if (i % 2 === 0) {
        assert.equal(fuel.added, 0);
      }
      if (i >= 7) {
        assert.equal(session.state.assets.inverterUpgraded, true);
        assert.equal(session.state.assets.purifierBuilt, true);
      }
    }
    assert.equal(getMissionStatus(session.state, getSessionConfig(session)).kind, "ongoing");
    assert.equal(session.history.length, 6);
    assert.equal(session.reportTotals.evaluatedShifts, 24);
  }
  assert.deepEqual([0, 2, 6, 10].map(getEnduranceStage), [
    "После шторма", "Затяжной циклон", "Водный кризис", "Выносливость",
  ]);
});

test("Endurance forecasts are bounded and reproducible, and a surge only changes the current shift", () => {
  const opening = createGameSession({ seed: 33 });
  assert.equal(triggerDynamicSurge(opening).triggered, false);
  let session = opening;
  for (let i = 0; i < 3; i++) {
    const planned = planShift(session);
    session = commitShiftSimulation(planned, prepareShiftSimulation(planned));
  }
  const cfg = getSessionConfig(session);
  const first = triggerDynamicSurge(session);
  const second = triggerDynamicSurge(session);
  assert.equal(first.triggered, true);
  assert.deepEqual(first.session.waveState, second.session.waveState);
  assert.equal(triggerDynamicSurge(first.session).triggered, false);
  assert.notDeepEqual(getSessionConfig(first.session).events[0], cfg.events[0]);
  assert.deepEqual(getSessionConfig(first.session).events.slice(1), cfg.events.slice(1));
  assert.equal(Math.max(...first.session.dpResult.nodes.map((node) => node.stage)), session.state.completedShifts + 3);
  assert.deepEqual(getEnduranceShiftConfig(33, 17), getEnduranceShiftConfig(33, 17));
  assert.equal(getShiftEvent(54, getEnduranceShiftConfig(33, 54)).shiftNumber, 55);
});

test("A failed endurance shift does not receive the next delivery", () => {
  const session = createGameSession({ seed: 7 });
  const planned = planShift(session);
  const second = commitShiftSimulation(planned, prepareShiftSimulation(planned));
  const bad = applySuboptimalDiesel(second, "4");
  const prepared = prepareShiftSimulation(bad);
  assert.equal(prepared.result.status.kind, "lost");
  assert.equal(prepared.result.resourceLedger?.fuel.added, 0);
  assert.equal(prepared.result.resourceLedger?.metal.added, 0);
  assert.equal(commitShiftSimulation(bad, prepared).state.completedShifts, 2);
});

test("An endurance checkpoint resumes the same shift and restores supplies, builds and report totals", () => {
  let payload: string | null = null;
  const storage = {
    getItem: () => payload,
    setItem: (_key: string, value: string) => { payload = value; },
    removeItem: () => { payload = null; },
  };
  let session = createGameSession({ seed: 16 });
  for (let i = 0; i < 2; i++) {
    const planned = planShift(session);
    session = commitShiftSimulation(planned, prepareShiftSimulation(planned));
  }
  saveEnduranceCheckpoint(storage, session);
  const resumed = loadEnduranceCheckpoint(storage);
  assert.ok(resumed);
  assert.deepEqual(resumed.state, session.state);
  assert.deepEqual(resumed.reportTotals, session.reportTotals);
  assert.deepEqual(resumed.history.map((entry) => entry.shiftNumber), [1, 2]);
  assert.deepEqual(resumed.waveState, session.waveState);
  assert.match(renderStartMenu(resumed.state.completedShifts), /Продолжить со смены 3/);
  assert.doesNotMatch(renderStartMenu(null), /data-select-profile/);
  saveEnduranceCheckpoint(storage, null);
  assert.equal(loadEnduranceCheckpoint(storage), null);
});
