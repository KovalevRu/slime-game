import assert from "node:assert/strict";
import test from "node:test";
import {
  dieselCost,
  solveBrokenLinesToEnd,
  solveGridDpToEnd,
  solveLagrangeToEnd,
  solveProductionPlanToEnd,
} from "../src/algorithms/index.ts";
import { createInitialGridState, MISSION_CONFIG } from "../src/domain/mission.ts";
import { applyModifiersToConfig, INITIAL_WAVES, SHIFT2_CRISIS_WAVES } from "../src/domain/events.ts";

test("Piyavsky-Shubert broken lines solver converges within epsilon", () => {
  const res = solveBrokenLinesToEnd(0, 1, MISSION_CONFIG.diesel);
  assert.equal(res.status, "converged");
  assert.ok(res.best !== null);
  assert.ok(res.optimalityGap <= MISSION_CONFIG.diesel.searchTolerance + 1e-9);
  const exactBest = dieselCost(res.best.x, MISSION_CONFIG.diesel);
  assert.ok(Math.abs(exactBest - res.best.value) < 1e-9);
  assert.ok(res.best.x >= 0 && res.best.x <= 1);
});

test("Lagrange KKT respects dynamic wave weights and tighter caps", () => {
  const wave = SHIFT2_CRISIS_WAVES[0]!; // deep-freeze-deficit [8, 7, 1], caps [4.5, 3.6, 1.5]
  const applied = applyModifiersToConfig(MISSION_CONFIG, [wave]);
  const sol = solveLagrangeToEnd(6.5, applied.config.lagrange.weights, applied.config.lagrange.caps);
  assert.ok(sol.allocation.residential <= 4.5 + 1e-7);
  assert.ok(sol.allocation.pump <= 3.6 + 1e-7);
  assert.ok(sol.allocation.workshop <= 1.5 + 1e-7);
  assert.ok(sol.allocation.residential + sol.allocation.pump + sol.allocation.workshop <= 6.5 + 1e-7);
  assert.ok(sol.allocation.residential > sol.allocation.workshop);
});

test("Simplex solver maximizes cable and parts under workshop energy, metal, and components", () => {
  const state = createInitialGridState(MISSION_CONFIG);
  const sol = solveProductionPlanToEnd(state, 2.5, MISSION_CONFIG);
  assert.equal(sol.session.status, "optimal");
  assert.ok(sol.plan !== null);
  assert.ok(sol.plan.cable <= MISSION_CONFIG.production.cableMax + 1e-7);
  assert.ok(sol.plan.cable + sol.plan.parts <= 2.5 + 1e-7);
  assert.ok(sol.plan.cable * 5 + sol.plan.parts * 4 > 10);
});

test("Bellman DP finds feasible winning strategy on initial state across every initial wave", () => {
  const base = createInitialGridState(MISSION_CONFIG);
  for (const wave of INITIAL_WAVES) {
    const applied = applyModifiersToConfig(MISSION_CONFIG, [wave]);
    const dp = solveGridDpToEnd(base, applied.config);
    assert.equal(dp.feasible, true, `DP infeasible for wave ${wave.id}`);
    assert.ok(dp.initialValue !== null && dp.initialValue > 0);
    assert.equal(dp.policy[0]?.action, "repair", `Expected repair in Shift 1 for ${wave.id}`);
  }
});
