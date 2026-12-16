import assert from "node:assert/strict";
import test from "node:test";
import { optimalShiftOperations, solveGridDpToEnd } from "../src/algorithms/index.ts";
import { BALANCE_CONFIG } from "../src/domain/balance.ts";
import { applyModifiersToConfig, INITIAL_WAVES, SHIFT2_CRISIS_WAVES, SURGE_POOL } from "../src/domain/events.ts";
import { FIELD_REPAIR_COST, MISSION_CONFIG, createInitialGridState, getMissionProfile } from "../src/domain/mission.ts";
import { getCableMaxLimit, getDamagedAssetKeys, getEffectivePumpYield, getEnergyCaps, getPassiveWaterBonus } from "../src/domain/model.ts";
import { simulateShiftExecution } from "../src/transitions/shift.ts";
import { createGameSession, repairDamagedAsset, applySuboptimalDiesel, submitBatteryDelta, submitLagrangeDirect, submitProductionPlan, selectRecoveryAction, prepareShiftSimulation, commitShiftSimulation } from "../src/app/session.ts";
import type { ShiftDecisions } from "../src/domain/types.ts";

function buildOptimalShiftDecisions(
  state: ReturnType<typeof createInitialGridState>,
  config: typeof MISSION_CONFIG,
): ShiftDecisions {
  const ops = optimalShiftOperations(state, config);
  assert.ok(ops !== null, "Expected feasible shift operations");
  const dp = solveGridDpToEnd(state, config, ops);
  return {
    ...ops,
    recoveryAction: dp.policy[0]?.action ?? null,
  };
}

test("All wave + crisis + surge combinations survive cleanly with 0 casualties", () => {
  for (const w1 of INITIAL_WAVES) {
    const cfg1 = applyModifiersToConfig(MISSION_CONFIG, [w1]).config;
    const s0 = createInitialGridState(cfg1);
    const dec1 = buildOptimalShiftDecisions(s0, cfg1);
    const res1 = simulateShiftExecution(s0, dec1, cfg1);
    assert.ok(res1.nextState !== null);
    assert.equal(res1.casualtiesInShift.length, 0, `Unexpected shift 1 casualty on ${w1.id}`);
    assert.equal(res1.status.kind, "ongoing");

    for (const w2 of SHIFT2_CRISIS_WAVES) {
      for (const surge of [null, ...SURGE_POOL]) {
        const mods = surge ? [w2, surge] : [w2];
        const cfg2 = applyModifiersToConfig(MISSION_CONFIG, mods).config;
        const dec2 = buildOptimalShiftDecisions(res1.nextState, cfg2);
        const res2 = simulateShiftExecution(res1.nextState, dec2, cfg2);
        assert.equal(
          res2.status.kind,
          "won",
          `Failed on ${w1.id} -> ${w2.id}${surge ? " + " + surge.id : ""}: ${res2.status.reason}`,
        );
        assert.equal(res2.casualtiesInShift.length, 0);
      }
    }
  }
});

test("Unconstrained mistakes trigger real physical accidents, transformer burns, and casualties", () => {
  const s0 = createInitialGridState(MISSION_CONFIG);

  // 1. Diesel overspeed explosion -> Olga casualty + dieselDamaged
  const dieselCrash = simulateShiftExecution(s0, {
    dieselLoad: 1.5,
    batteryDelta: 0,
    switches: { residential: true, branch: false, pump: true, workshop: true },
    energy: { residential: 3, pump: 2, workshop: 1 },
    production: { cable: 0, parts: 0 },
    recoveryAction: null,
  });
  assert.equal(dieselCrash.nextState?.assets.dieselDamaged, true);
  assert.ok(dieselCrash.casualtiesInShift.some((c) => c.id === "npc-olga"));

  // 2. Broken branch short circuit -> Max casualty
  const branchShort = simulateShiftExecution(s0, {
    dieselLoad: 0.48,
    batteryDelta: 0,
    switches: { residential: true, branch: true, pump: true, workshop: true },
    energy: { residential: 3.2, pump: 2, workshop: 1 },
    production: { cable: 1, parts: 1 },
    recoveryAction: null,
  });
  assert.ok(branchShort.casualtiesInShift.some((c) => c.id === "npc-max"));

  // 3. Feeder line cap breach -> transformer burnout persists (residentialDamaged & pumpDamaged) + substation fault event
  const transformerBurn = simulateShiftExecution(s0, {
    dieselLoad: 0.48,
    batteryDelta: 0,
    switches: { residential: true, branch: false, pump: true, workshop: true },
    energy: { residential: 6.2, pump: 5.2, workshop: 1.0 },
    production: { cable: 0.5, parts: 0.5 },
    recoveryAction: null,
  });
  assert.equal(transformerBurn.nextState?.assets.residentialDamaged, true);
  assert.equal(transformerBurn.nextState?.assets.pumpDamaged, true);
  assert.ok(transformerBurn.timeline.some((ev) => ev.title.includes("сгорел трансформатор")));

  // 4. Fatal substation overload -> blackout + substationDamaged + Dima casualty
  const substationBlast = simulateShiftExecution(s0, {
    dieselLoad: 0.48,
    batteryDelta: 0,
    switches: { residential: true, branch: false, pump: true, workshop: true },
    energy: { residential: 5, pump: 4, workshop: 3 },
    production: { cable: 0, parts: 0 },
    recoveryAction: null,
  });
  assert.equal(substationBlast.nextState?.assets.substationDamaged, true);
  assert.ok(substationBlast.casualtiesInShift.some((c) => c.id === "npc-dima"));
});

test("Efficiency threshold allows tolerable near-optimal runs and fails systemic inefficiency", () => {
  assert.equal(BALANCE_CONFIG.thresholds.survivalOverall, 0.78);

  const cfg = applyModifiersToConfig(MISSION_CONFIG, [INITIAL_WAVES[3]!]).config; // storm-front (solar 1.25, caps [5, 4, 2.8])
  const s0 = createInitialGridState(cfg);
  const ops = optimalShiftOperations(s0, cfg)!;
  const dp = solveGridDpToEnd(s0, cfg, ops);
  const optUtility =
    cfg.lagrange.weights[0] * Math.log1p(ops.energy.residential) +
    cfg.lagrange.weights[1] * Math.log1p(ops.energy.pump) +
    cfg.lagrange.weights[2] * Math.log1p(ops.energy.workshop);
  const optZ =
    cfg.production.cableObjectiveWeight * ops.production.cable +
    cfg.production.partsObjectiveWeight * ops.production.parts;

  const ref = {
    dieselOptimalX: ops.dieselLoad,
    dieselOptimalCost: 0.216,
    dieselOptimalEnergy: cfg.diesel.baseEnergy + cfg.diesel.energyPerLoad * ops.dieselLoad,
    lagrangeOptimalUtility: optUtility,
    lagrangeOptimalAllocation: ops.energy,
    simplexOptimalValue: optZ,
    simplexOptimalPlan: ops.production,
    dpOptimalValue: dp.initialValue,
    dpOptimalAction: dp.policy[0]?.action ?? null,
    dpChosenValue: dp.initialValue,
  };

  // Slightly suboptimal allocation (passes >= 78% without accidents)
  const nearOpt = simulateShiftExecution(
    s0,
    {
      dieselLoad: 0.45,
      batteryDelta: 0,
      switches: { residential: true, branch: false, pump: true, workshop: true },
      energy: { residential: 2.85, pump: 2.0, workshop: 1.9 },
      production: { cable: 1.0, parts: 0.9 },
      recoveryAction: "repair",
    },
    cfg,
    ref,
  );
  assert.equal(nearOpt.evaluation?.survivedThreshold, true);
  assert.equal(nearOpt.accidents.length, 0);

  // Severely inefficient run (< 78%) fails systemic threshold even without line breaches
  const lowEff = simulateShiftExecution(
    s0,
    {
      dieselLoad: 0.05,
      batteryDelta: 0,
      switches: { residential: true, branch: false, pump: true, workshop: true },
      energy: { residential: 1.2, pump: 0.8, workshop: 0.4 },
      production: { cable: 0, parts: 0 },
      recoveryAction: null,
    },
    cfg,
    { ...ref, dpChosenValue: null },
  );
  assert.equal(lowEff.evaluation?.survivedThreshold, false);
  assert.ok(lowEff.accidents.length > 0);
});

test("Damaged nodes can be repaired across shifts using repairDamagedAsset", () => {
  let s2 = createGameSession({ profileId: "after-storm" });
  s2 = {
    ...s2,
    waveState: {
      ...s2.waveState,
      sessionWave: INITIAL_WAVES[3]!,
      effectiveConfig: applyModifiersToConfig(MISSION_CONFIG, [INITIAL_WAVES[3]!]).config,
    },
  };
  s2 = applySuboptimalDiesel(s2, "0.48");
  s2 = submitBatteryDelta(s2, "0");
  const fdPump = new FormData();
  fdPump.set("residential", "2.8");
  fdPump.set("pump", "4.25"); // > 4.0 + grace -> pumpDamaged, sum 7.05 <= budget 7.09
  fdPump.set("workshop", "0");
  s2 = submitLagrangeDirect(s2, fdPump);
  const fdZero = new FormData();
  fdZero.set("cable", "0");
  fdZero.set("parts", "0");
  s2 = submitProductionPlan(s2, fdZero);
  s2 = selectRecoveryAction(s2, "wait");

  const prepared = prepareShiftSimulation(s2);
  assert.equal(prepared.result.nextState?.assets.pumpDamaged, true);
  let nextSession = commitShiftSimulation(s2, prepared);
  nextSession = {
    ...nextSession,
    state: {
      ...nextSession.state,
      cable: 1.0,
      parts: 1.0,
    },
  };
  assert.ok(getDamagedAssetKeys(nextSession.state).includes("pumpDamaged"));

  const repaired = repairDamagedAsset(nextSession, "pumpDamaged");
  assert.equal(repaired.state.assets.pumpDamaged, false);
  assert.ok(Math.abs(repaired.state.cable - (1.0 - FIELD_REPAIR_COST.cable)) < 1e-6);
  assert.ok(Math.abs(repaired.state.parts - (1.0 - FIELD_REPAIR_COST.parts)) < 1e-6);
});

test("Full 4-shift campaigns (campaign-4 and drought-4) complete cleanly with Greenhouse & Purifier mechanics", () => {
  for (const profileId of ["campaign-4", "drought-4"] as const) {
    const baseCfg = getMissionProfile(profileId);
    assert.equal(baseCfg.totalShifts, 4);

    // Run 4 shifts across a challenging sequence of initial + crisis waves
    let state = createInitialGridState(baseCfg);
    const waveSeq = [
      INITIAL_WAVES[0]!,
      SHIFT2_CRISIS_WAVES[0]!,
      SHIFT2_CRISIS_WAVES[1]!,
      SHIFT2_CRISIS_WAVES[2]!,
    ];

    for (let s = 0; s < 4; s += 1) {
      const cfg = applyModifiersToConfig(baseCfg, [waveSeq[s]!]).config;
      const ops = optimalShiftOperations(state, cfg);
      assert.ok(ops !== null, `Infeasible ops on ${profileId} shift ${s + 1}`);
      const dp = solveGridDpToEnd(state, cfg, ops);
      assert.equal(dp.feasible, true, `DP infeasible on ${profileId} shift ${s + 1}`);
      const action = dp.policy[0]?.action ?? null;
      const res = simulateShiftExecution(state, { ...ops, recoveryAction: action }, cfg);
      assert.equal(res.casualtiesInShift.length, 0);
      assert.ok(res.nextState !== null);
      state = res.nextState;
    }

    assert.equal(state.completedShifts, 4);
    assert.equal(state.assets.branchDamaged, false);
    assert.ok(state.water >= baseCfg.water.minimumVictory);
    assert.ok(state.comfort >= baseCfg.comfort.minimumVictory);
  }

  // Verify Greenhouse & Purifier mechanical bonuses
  const cfg4 = getMissionProfile("campaign-4");
  const s0 = createInitialGridState(cfg4);
  const sWithBoth = {
    ...s0,
    assets: { ...s0.assets, greenhouseBuilt: true, purifierBuilt: true },
  };
  assert.ok(getEnergyCaps(sWithBoth.assets.switches, cfg4, sWithBoth).workshop > getEnergyCaps(s0.assets.switches, cfg4, s0).workshop);
  assert.ok(getCableMaxLimit(sWithBoth, cfg4) > getCableMaxLimit(s0, cfg4));
  assert.ok(getEffectivePumpYield(sWithBoth, cfg4) > getEffectivePumpYield(s0, cfg4));
  assert.ok(getPassiveWaterBonus(sWithBoth, cfg4) > 0);
});
