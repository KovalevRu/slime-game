/**
 * Balance & survival-threshold constants.
 * Adjust thresholds here to tune how strictly the game enforces mathematical optimality
 * vs allowing the village to survive with tolerable losses.
 */
export interface BalanceConfig {
  /** Minimum efficiency ratios (0..1) relative to the hidden reference algorithm. */
  thresholds: {
    /** Overall weighted cycle efficiency required to avoid systemic grid failure (e.g. 0.78 = 78%). */
    survivalOverall: number;
    /** Minimum acceptable efficiency for 01 Diesel / Piyavsky-Shubert. */
    dieselMinEfficiency: number;
    /** Minimum acceptable utility efficiency for 02 Grid / Lagrange KKT. */
    lagrangeMinEfficiency: number;
    /** Minimum acceptable output value efficiency for 03 Workshop / Simplex. */
    simplexMinEfficiency: number;
    /** Minimum acceptable continuation value efficiency for 04 Development / Bellman DP. */
    dpMinEfficiency: number;
  };
  /** Relative importance of each station in the combined cycle efficiency score (sum = 1). */
  weights: {
    diesel: number;
    lagrange: number;
    simplex: number;
    dp: number;
  };
  /** Physical grace tolerances before minor miscalculations escalate into equipment failures. */
  tolerances: {
    /** Extra load above 1.00 allowed with heavy wear before overspeed explosion. */
    dieselMaxOverspeedGrace: number;
    /** Fuel deficit allowed as hot-running wear penalty instead of immediate dry-run destruction. */
    fuelOverburnGrace: number;
    /** Battery delta overshoot allowed as minor stress without blowing the controller. */
    batteryBoundsGrace: number;
    /** Fractional overshoot above a feeder cap allowed with transformer heating instead of burnout. */
    lineCapGraceFraction: number;
    /** Absolute overshoot floor above a feeder cap before burnout. */
    lineCapGraceAbs: number;
    /** Fractional overshoot above total grid budget causing voltage sag instead of blackout. */
    gridOverloadGraceFraction: number;
    /** Absolute overload margin causing brownout sag instead of hard blackout. */
    gridOverloadGraceAbs: number;
    /** Excess above substation budget that triggers fatal arc-flash casualties. */
    substationFatalOverload: number;
    /** Production constraint slack clamped with rework penalty instead of jamming the lathe. */
    productionConstraintGrace: number;
    /** Minimum residential power needed to avoid comfort loss (slightly softer than strict 3.0). */
    residentialComfortThreshold: number;
  };
}

export const BALANCE_CONFIG: BalanceConfig = {
  thresholds: {
    survivalOverall: 0.78,
    dieselMinEfficiency: 0.75,
    lagrangeMinEfficiency: 0.78,
    simplexMinEfficiency: 0.75,
    dpMinEfficiency: 0.75,
  },
  weights: {
    diesel: 0.25,
    lagrange: 0.30,
    simplex: 0.20,
    dp: 0.25,
  },
  tolerances: {
    dieselMaxOverspeedGrace: 0.05,
    fuelOverburnGrace: 0.08,
    batteryBoundsGrace: 0.06,
    lineCapGraceFraction: 0.06,
    lineCapGraceAbs: 0.08,
    gridOverloadGraceFraction: 0.08,
    gridOverloadGraceAbs: 0.15,
    substationFatalOverload: 2.6,
    productionConstraintGrace: 0.08,
    residentialComfortThreshold: 2.7,
  },
};

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
