/**
 * Exact Finite-Sample Beta-Binomial Mixture E-Process for Anytime-Valid Sequential Rollout Gating.
 *
 * Fixes two critical bugs from v1:
 *  1. Valid from n = 1 with ZERO collapse at k = 0 (unlike asymptotic CLT AsympCS where s^2 = 0).
 *  2. FIXED UCB-to-Ship / LCB-or-Circuit-Breaker-to-Kill rule:
 *       - SHIP/PROMOTE iff UCB(SilentError) < 1.5% AND UCB(Override) < 12% AND !circuitBreaker
 *       - KILL/ROLLBACK iff LCB(SilentError) > 1.5% OR LCB(Override) > 12% OR instant circuit breaker
 *       - Otherwise CONTINUE_OBSERVING (never false-kills an accurate model at n=50, k=0!)
 */

export interface EProcessInterval {
  n: number;
  k: number;
  empiricalRate: number;
  lcb: number;
  ucb: number;
  alpha: number;
  eValueAtThreshold: number;
}

export interface RolloutEpochKey {
  policyVersionHash: string;
  modelVersion: string;
}

export interface RolloutObservation {
  invoiceId: string;
  vendorId: string;
  amountMinor: number;
  hadHumanOverride: boolean;
  hadSilentError: boolean;
  silentErrorAmountMinor: number;
  epoch: RolloutEpochKey;
}

export interface RolloutGateInput {
  epoch: RolloutEpochKey;
  observations: RolloutObservation[];
  silentErrorThreshold?: number; // default 0.015 (1.5%)
  overrideRateThreshold?: number; // default 0.12 (12%)
  alpha?: number; // default 0.05 (95% anytime-valid CS)
  monetaryBreakerMinor?: number; // default 10_000 ($100)
}

export type RolloutGateVerdict = 'PROMOTE' | 'CONTINUE_OBSERVING' | 'KILL_ROLLBACK';

export interface RolloutGateDecision {
  verdict: RolloutGateVerdict;
  epoch: RolloutEpochKey;
  totalInEpoch: number;
  ignoredStaleEpochCount: number;
  silentError: EProcessInterval;
  overrideRate: EProcessInterval;
  circuitBreakerTripped: boolean;
  circuitBreakerReasons: string[];
  explanation: string;
}

export interface MicroGraduationInput {
  vendorId: string;
  verifiedInvoiceCount: number;
  silentErrorCount: number;
  circuitBreakerActive: boolean;
  invoiceAmountMinor: number;
  maxMicroGradAmountMinor?: number; // default 50_000 ($500)
  minVendorInvoices?: number; // default 20
}

export interface MicroGraduationResult {
  eligible: boolean;
  reasons: string[];
}

/**
 * Lanczos approximation for log(Gamma(z)), accurate to ~1e-13 for all z > 0.
 */
function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7
  ];

  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = p[0]!;
  for (let i = 1; i < g + 2; i++) {
    x += p[i]! / (zm1 + i);
  }
  const t = zm1 + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

function logBeta(a: number, b: number): number {
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

/**
 * Computes log E_n(p) for the exact Beta(priorA, priorB)-Binomial mixture e-process:
 *   E_n(p) = B(priorA + k, priorB + n - k) / (B(priorA, priorB) * p^k * (1 - p)^(n - k))
 *
 * Under H0: true Bernoulli parameter == p, E_n(p) is an exact non-negative martingale with E[E_n(p)] = 1
 * for ALL finite n >= 1, including k = 0 and k = n!
 */
export function logBetaBinomialMixtureEValue(
  n: number,
  k: number,
  p: number,
  priorA = 1,
  priorB = 20
): number {
  if (n === 0) return 0;
  if (p <= 0) {
    return k > 0 ? Number.POSITIVE_INFINITY : logBeta(priorA, priorB + n) - logBeta(priorA, priorB);
  }
  if (p >= 1) {
    return k < n ? Number.POSITIVE_INFINITY : logBeta(priorA + n, priorB) - logBeta(priorA, priorB);
  }
  const logMix = logBeta(priorA + k, priorB + n - k) - logBeta(priorA, priorB);
  const logNull = k * Math.log(p) + (n - k) * Math.log(1 - p);
  return logMix - logNull;
}

/**
 * Computes exact finite-sample anytime-valid (1 - alpha) confidence sequence [LCB, UCB]
 * by inverting the convex Beta-Binomial mixture e-value { p : log E_n(p) < log(1/alpha) }.
 * Valid from n = 1, never collapses when k = 0.
 */
export function computeExactEProcessInterval(params: {
  n: number;
  k: number;
  threshold: number;
  alpha?: number;
  priorA?: number;
  priorB?: number;
}): EProcessInterval {
  const n = Math.max(0, Math.floor(params.n));
  const k = Math.max(0, Math.min(n, Math.floor(params.k)));
  const alpha = params.alpha ?? 0.05;
  const priorA = params.priorA ?? 1;
  const priorB = params.priorB ?? 20;

  if (n === 0) {
    return {
      n: 0,
      k: 0,
      empiricalRate: 0,
      lcb: 0,
      ucb: 1,
      alpha,
      eValueAtThreshold: 1
    };
  }

  const logCutoff = Math.log(1 / alpha);
  const pHat = k / n;

  // Solve UCB in [pHat, 1] via 48-step bisection
  let ucb = 1;
  if (k < n) {
    let lo = pHat;
    let hi = 1 - 1e-12;
    if (logBetaBinomialMixtureEValue(n, k, hi, priorA, priorB) >= logCutoff) {
      for (let i = 0; i < 48; i++) {
        const mid = (lo + hi) / 2;
        if (logBetaBinomialMixtureEValue(n, k, mid, priorA, priorB) >= logCutoff) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      ucb = hi;
    } else {
      ucb = 1;
    }
  }

  // Solve LCB in [0, pHat] via 48-step bisection
  let lcb = 0;
  if (k > 0) {
    let lo = 1e-12;
    let hi = pHat;
    if (logBetaBinomialMixtureEValue(n, k, lo, priorA, priorB) >= logCutoff) {
      for (let i = 0; i < 48; i++) {
        const mid = (lo + hi) / 2;
        if (logBetaBinomialMixtureEValue(n, k, mid, priorA, priorB) >= logCutoff) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      lcb = lo;
    } else {
      lcb = 0;
    }
  }

  const logEAtThreshold = logBetaBinomialMixtureEValue(n, k, params.threshold, priorA, priorB);
  const eValueAtThreshold =
    logEAtThreshold > 50 ? Number.POSITIVE_INFINITY : Number(Math.exp(logEAtThreshold).toFixed(4));

  return {
    n,
    k,
    empiricalRate: Number(pHat.toFixed(6)),
    lcb: Number(lcb.toFixed(6)),
    ucb: Number(ucb.toFixed(6)),
    alpha,
    eValueAtThreshold
  };
}

/**
 * Cohort-pooled sequential rollout gate with:
 *  - Epoch pinning by (policyVersionHash, modelVersion)
 *  - Exact finite-sample Beta-Binomial mixture e-process
 *  - FIXED UCB-to-Ship / LCB-or-Circuit-Breaker-to-Kill decision rule
 */
export function evaluateRolloutGate(input: RolloutGateInput): RolloutGateDecision {
  const silentThreshold = input.silentErrorThreshold ?? 0.015;
  const overrideThreshold = input.overrideRateThreshold ?? 0.12;
  const alpha = input.alpha ?? 0.05;
  const monetaryBreakerMinor = input.monetaryBreakerMinor ?? 10_000; // $100

  // Epoch-pinning filter: discard observations from older policyVersionHash or modelVersion
  const inEpoch = input.observations.filter(
    (o) =>
      o.epoch.policyVersionHash === input.epoch.policyVersionHash &&
      o.epoch.modelVersion === input.epoch.modelVersion
  );
  const ignoredStaleEpochCount = input.observations.length - inEpoch.length;

  const n = inEpoch.length;
  const silentErrors = inEpoch.filter((o) => o.hadSilentError);
  const overrides = inEpoch.filter((o) => o.hadHumanOverride);

  // Instant deterministic circuit breakers (protect capital before statistical significance is reached)
  const circuitBreakerReasons: string[] = [];
  const severeMonetaryError = silentErrors.find(
    (o) => o.silentErrorAmountMinor > monetaryBreakerMinor
  );
  if (severeMonetaryError) {
    circuitBreakerReasons.push(
      `MONETARY_BREAKER: Silent error of $${(severeMonetaryError.silentErrorAmountMinor / 100).toFixed(2)} on ${severeMonetaryError.invoiceId} exceeds $${(monetaryBreakerMinor / 100).toFixed(2)} cap.`
    );
  }

  const last50 = inEpoch.slice(-50);
  const silentInLast50 = last50.filter((o) => o.hadSilentError).length;
  if (silentInLast50 >= 2) {
    circuitBreakerReasons.push(
      `ROLLING_50_BREAKER: ${silentInLast50} silent errors detected within rolling 50 invoices (>= 2 triggers instant rollback).`
    );
  }

  const circuitBreakerTripped = circuitBreakerReasons.length > 0;

  const silentInterval = computeExactEProcessInterval({
    n,
    k: silentErrors.length,
    threshold: silentThreshold,
    alpha,
    priorA: 1,
    priorB: 30
  });

  const overrideInterval = computeExactEProcessInterval({
    n,
    k: overrides.length,
    threshold: overrideThreshold,
    alpha,
    priorA: 1,
    priorB: 8
  });

  // FIXED RULE:
  //  - KILL iff circuit breaker OR LCB > threshold (never kills on UCB > threshold!)
  //  - PROMOTE iff !circuitBreaker AND UCB(silent) < 1.5% AND UCB(override) < 12%
  //  - Otherwise CONTINUE_OBSERVING
  if (
    circuitBreakerTripped ||
    silentInterval.lcb > silentThreshold ||
    overrideInterval.lcb > overrideThreshold
  ) {
    const reasons: string[] = [...circuitBreakerReasons];
    if (silentInterval.lcb > silentThreshold) {
      reasons.push(
        `Silent error LCB (${(silentInterval.lcb * 100).toFixed(2)}%) exceeded ${(silentThreshold * 100).toFixed(1)}% safety budget.`
      );
    }
    if (overrideInterval.lcb > overrideThreshold) {
      reasons.push(
        `Override rate LCB (${(overrideInterval.lcb * 100).toFixed(2)}%) exceeded ${(overrideThreshold * 100).toFixed(1)}% budget.`
      );
    }
    return {
      verdict: 'KILL_ROLLBACK',
      epoch: input.epoch,
      totalInEpoch: n,
      ignoredStaleEpochCount,
      silentError: silentInterval,
      overrideRate: overrideInterval,
      circuitBreakerTripped,
      circuitBreakerReasons,
      explanation: `KILL / ROLLBACK triggered: ${reasons.join(' ')}`
    };
  }

  if (
    n > 0 &&
    silentInterval.ucb < silentThreshold &&
    overrideInterval.ucb < overrideThreshold
  ) {
    return {
      verdict: 'PROMOTE',
      epoch: input.epoch,
      totalInEpoch: n,
      ignoredStaleEpochCount,
      silentError: silentInterval,
      overrideRate: overrideInterval,
      circuitBreakerTripped: false,
      circuitBreakerReasons: [],
      explanation: `PROMOTE approved at n=${n}: Silent Error UCB (${(silentInterval.ucb * 100).toFixed(2)}%) < ${(silentThreshold * 100).toFixed(1)}% and Override UCB (${(overrideInterval.ucb * 100).toFixed(2)}%) < ${(overrideThreshold * 100).toFixed(1)}%.`
    };
  }

  return {
    verdict: 'CONTINUE_OBSERVING',
    epoch: input.epoch,
    totalInEpoch: n,
    ignoredStaleEpochCount,
    silentError: silentInterval,
    overrideRate: overrideInterval,
    circuitBreakerTripped: false,
    circuitBreakerReasons: [],
    explanation: `CONTINUE OBSERVING at n=${n}: Silent Error CI [${(silentInterval.lcb * 100).toFixed(2)}%, ${(silentInterval.ucb * 100).toFixed(2)}%] still spans ${(silentThreshold * 100).toFixed(1)}% gate (0 false kills; awaiting sufficient evidence).`
  };
}

/**
 * Per-vendor micro-graduation gate:
 * Allows low-stakes (<$500) invoices from a proven vendor (n >= 20, 0 silent errors, no active breaker)
 * to graduate early while cohort-wide promotion continues accumulating evidence.
 */
export function evaluateVendorMicroGraduation(
  input: MicroGraduationInput
): MicroGraduationResult {
  const maxAmount = input.maxMicroGradAmountMinor ?? 50_000; // $500
  const minInvoices = input.minVendorInvoices ?? 20;
  const reasons: string[] = [];

  if (input.circuitBreakerActive) {
    reasons.push('VENDOR_CIRCUIT_BREAKER_ACTIVE');
  }
  if (input.verifiedInvoiceCount < minInvoices) {
    reasons.push(`INSUFFICIENT_VENDOR_HISTORY:${input.verifiedInvoiceCount}/${minInvoices}`);
  }
  if (input.silentErrorCount > 0) {
    reasons.push(`SILENT_ERRORS_PRESENT:${input.silentErrorCount}`);
  }
  if (input.invoiceAmountMinor >= maxAmount) {
    reasons.push(`AMOUNT_ABOVE_MICRO_CAP:${input.invoiceAmountMinor}>=${maxAmount}`);
  }

  return {
    eligible: reasons.length === 0,
    reasons
  };
}
