# Part E — Metrics, Guardrails & Staged Rollout (`05_metrics_and_experiment.md`)

> **Goal:** Prove with hard numbers, explicit baselines, time windows, and statistically sound guardrails that **ProofLedger AP** eliminates the **Week-3 AI Trust Cliff** (68% Week-3 drop-off → `<25%` drop-off) without letting a single silent financial error slip through.

---

## 1. Core Metrics Framework (With Baselines & Time Windows)

Every metric has an explicit operational definition, baseline, target, and measurement window:

| Metric Type | Metric Name | Exact Operational Formula | Baseline (Problem Brief / Primary Research) | Target & Time Window | Why This Metric |
|---|---|---|---|---|---|
| **North Star** | **Verified Fast-Path Invoices per Ops Hour (at `<1.5%` Silent Error)** | `(Invoices approved via Assisted Review in <30s OR Selective Auto-Approve with 0 silent errors) ÷ Total Ops Review Hours` | **~13.3 invoices/hr** (manual avg `4.5 min/invoice`; `2/2` active users in Part A check 100% of fields) | **`>=28 invoices/hr`** (`>=40%` net verification time reduction) sustained at **Week 4** | Prevents gaming: speed alone fails if silent errors spike; accuracy alone fails if users still recheck everything for 4.5 min/bill. |
| **Activation** | **Day-1 Time-to-First-Cited-Invoice (`<2 min`)** | `% of new workspaces completing their first grounded, PO-matched invoice review within 120 seconds of signup` | **`0% <15 min`** in Part A (`0/3` under 15m; `R04` dropped during setup; `R03`/`R05` took `15+ min`) | **`>=75%`** within **first session (Day 1)** | Directly measures elimination of **Cause #3** (slow Day-1 value). |
| **Retention** | **Week-3 Active Review Team Retention** | `% of activated workspaces (completed >=1 invoice in Week 1) that process >=5 real vendor invoices during Week 3` | **`32%`** (`100% - 68%` Week-3 drop-off from problem brief) | **`>=70%`** at **Week 3** (+38 pp lift) | Directly measures closing the **Week-3 AI Trust Cliff**. |
| **AI Guardrail #1** | **Substantive Override Rate** | `Invoices with human edit to amount, vendor, PO match, tax, or GL (Q11=C/D) ÷ Total AI-assisted invoices reviewed` | **~18.4%** market AP exception baseline (*Ardent Partners 2024–2025*) | **`<=12.0%`** rolling **14-day window** (alert at `>10%`) | Detects extraction/layout drift or unseen-vendor decay *before* reviewers suffer babysitting fatigue (`R03` checking-creep failure mode). |
| **AI Guardrail #2** | **QA-Sampled Silent Error Rate (SER)** | `Confirmed monetary/vendor/policy errors discovered on high-confidence (>=0.90) or auto-approved invoices ÷ Total high-confidence/auto invoices audited via blind QA holdout` | Unmeasured in legacy tools (the "Observability Paradox" — errors only surface via angry vendors/audits) | **`<=1.5%` overall** and **`0%` silent monetary errors `>\$100`** over rolling **14-day window** | Protects against **Cause #1** (one confident mistake collapsing trust). Measured honestly via **adaptive blind canary holdouts (`20% → 10% → 5%`)**. |

---

## 2. Ship-or-Kill Rule: Moving from Shadow Mode → Assisted Review (Mandatory)

In **Stage 1 (True Blind Shadow Mode)**, ProofLedger AP runs silently behind the Finance Manager's existing workflow (`failClosedShadow()` guarantees `effective = user-approval`, zero writes, and hides AI pills from the reviewer so ground-truth labels aren't polluted by automation bias).

### Exact Ship-or-Kill Decision Gate (Cohort-Evaluated over a 14-Day Window)

| Decision | Exact Metric & Statistical Threshold | Time Window & Minimum Sample | Automated Action |
|---|---|---|---|
| **SHIP (Promote to Stage 2: Assisted Review)** | **ALL 4 conditions hold:**<br>1. **Shadow Substantive Agreement `>= 88.0%`** (i.e., implied Override Rate **exact finite-sample UCB `<= 12.0%`** at `α = 0.05`)<br>2. **Shadow Silent Error Rate UCB `<= 1.5%`** on fields the engine would have marked `Green` (and **`0` silent monetary errors `>\$100`**)<br>3. **`0` Tier 0 safety violations** (`>=\$1,000`, BEC bank swap, split-invoice structuring, checksum mismatch)<br>4. **p95 end-to-end latency `<= 8.0s`** (`>=98%` within SLA) | **14 calendar days** AND minimum **`n >= 200` shadow-evaluated invoices** across the beta cohort (or **`n >= 30`** clean shadow invoices for an individual tenant's local readiness check) | Enable Assisted Review UI (clickable bbox highlights, Attention-Budget Header, 1-click inline edits, `>\$1,000` cognitive-forcing gate). |
| **HOLD (Extend & Tune)** | Neither Ship nor Kill triggered (e.g., `n < 200` OR `UCB > 1.5%` while `LCB <= 1.5%` with `0` major monetary misses) | Re-evaluate daily via **anytime-valid Beta-Binomial mixture e-process** (zero peeking penalty!) up to **Day 21** | Keep in Blind Shadow Mode; inspect top failure clusters via Counterfactual Policy Replay; fix extraction/matching prompts and reset epoch `(policyVersionHash, modelVersion)`. |
| **KILL / ROLLBACK (Halt Promotion)** | **ANY 1 condition triggers:**<br>1. **Exact finite-sample LCB of Shadow Silent Error Rate `> 1.5%`** (`α = 0.05`)<br>2. **Exact finite-sample LCB of Implied Override Rate `> 12.0%`**<br>3. **Instant Deterministic Circuit Breaker:** **`>=1` silent monetary error `>\$100`** OR **`>=2` silent errors in any rolling 50 shadow invoices** OR **`>=1` Tier 0 hard-gate bypass** | **Continuous (from `n = 1`)** — immediate trigger without waiting for Day 14 | Hard-block promotion; page AI Eng with exact `PolicyDecisionEvent` snapshot; do **not** expose uncalibrated AI pills to Finance Managers. |

> **Why LCB-to-Kill vs. UCB-to-Ship Matters Mathematically:** A common PM mistake is writing *"Kill if UCB > 1.5%"*. By the binomial Rule of 3, at `n = 50` clean invoices with **0 errors**, `UCB_95% ≈ 3/50 = 5.8% > 1.5%` — an inverted rule would **false-kill a 100%-accurate model on Day 1**! Our `packages/trust-kernel/src/rollout/e-process.ts` enforces **UCB `<` threshold to Promote** and **LCB `>` threshold (or Instant Circuit Breaker) to Kill**, verified with **0 false kills at `k = 0` (`n = 1..60`)** in our automated eval harness.

---

## 3. Full 3-Stage Rollout Plan with Hypothesis & Sample-Size Logic *(Stretch)*

### Core Experiment Hypothesis
> **If** we graduate B2B operations teams through **True Blind Shadow Mode → Assisted Review (Evidence-First BBox & Attention Budget) → Selective Auto-Approve (`<\$500` per-vendor micro-graduation with adaptive blind canary audits)**, **then** Week-3 active retention will rise from **32% to >=70%** and net review time per invoice will drop by **>=40%** (vs. manual baseline), **while keeping QA-sampled Silent Error Rate `<=1.5%` and `0` unsafe `>=\$1,000` payouts**.

### The 3 Rollout Stages

| Stage | Who Gets It & Duration | Autonomy Boundary | Monitoring & Canary Mechanism | Graduation / Rollback Rule |
|---|---|---|---|---|
| **Stage 1: Blind Shadow Mode** | **100% of Beta Cohort** (`15–20` SMB workspaces, ~100–150 invoices/workspace/mo) · **Days 1–14** | `effective = user-approval`; AI pills hidden from reviewer (Ops Lead can inspect via "Shadow X-Ray"). Zero mutations. | Compare counterfactual `PolicyDecisionEvent` against actual human approvals on 100% of bills (`~1,500–2,000` cohort bills in 14 days). | **Promote to Stage 2** on Ship Gate above; **Kill** on LCB breach or `>=1` `>\$100` silent monetary error. |
| **Stage 2: Assisted Review** | **Graduated Workspaces** · **Days 15–28 (Weeks 3–4)** | AI pre-fills grounded fields, shows Attention-Budget Header (*"1 of 9 fields flagged"*), side-by-side conflicts, 1-click inline edits, and selective `>\$1,000` cognitive-forcing modal. Every bill still gets explicit human sign-off. | Track real Override Rate, Verification Time (`ms` from open to approve), Week-3 retention, and per-vendor Discounted Beta-Binomial Trust Score (`gamma = 0.95/bill`, silent error `beta += 10`). | **Cohort A/B Test (50/50 split vs. legacy uncalibrated copilot control, or stepped-wedge across 20 SMBs)** measuring Week-3 retention lift. Individual vendors become eligible for Stage 3 micro-graduation once they hit **`n >= 20` consecutive clean bills, `0` silent errors, Trust Score `>= 0.95`**. |
| **Stage 3: Selective Auto-Approve** | **Micro-Graduated Vendors Only** · **Week 4+** | **Only** invoices satisfying **all 5 invariants** auto-post: (1) `amountMinor < 50_000` (`\$500` initial micro-cap, scaling to `<\$1,000`), (2) `minFieldConfidence >= 0.90` + checksum valid, (3) `0` PO/policy/duplicate/BEC conflicts, (4) Vendor Trust Score `>= 0.95` (`n >= 20`), (5) Rolling 24h vendor spend `< \$2,500`. | **Adaptive Blind Canary Holdout (`20%` initial → `10%` after 100 clean canaries → `5%` steady state):** randomly routes eligible auto-approve bills to human review so Silent Error Rate never goes blind! | **Instant Vendor Circuit Breaker:** `1` silent error on any canary or post-audit immediately demotes that vendor back to **Stage 2 (`Assisted Review`)** for the next **10 clean human-verified invoices**. Global cohort e-process LCB `> 1.5%` pauses Stage 3 across all tenants. |

### Sample-Size & Statistical Power Logic

1. **Primary Retention Experiment (Stage 2 Week-3 Retention Lift: `32% → 70%`, `+38 pp`):**
   - Two-proportion z-test (`α = 0.05` two-sided, `80%` power, `p₁ = 0.32`, `p₂ = 0.70`):
     $$n_{\text{per arm}} = \frac{(1.96 + 0.84)^2 \cdot [0.32(0.68) + 0.70(0.30)]}{(0.70 - 0.32)^2} \approx \frac{7.84 \times 0.4276}{0.1444} \approx 24 \text{ workspaces per arm}$$
   - Even for a conservative **+25 pp lift (`32% → 57%`)**, `n ≈ 60` workspaces/arm; for an early 20-workspace beta, we use **pre/post cohort benchmarking + within-workspace time-to-verify paired t-test** (which achieves `>95%` power to detect a 40% review-time drop with just `n = 15` workspaces / `300+` invoices!).
2. **Guardrail Silent Error Rate (`<= 1.5%`) — Why Two-Level Gating Is Mandatory:**
   - Proving an exact 95% upper confidence bound `UCB <= 1.5%` with `0` observed errors requires:
     $$n_{\text{audited}} \ge \frac{-\ln(0.05)}{0.015} \approx 200 \text{ clean audited invoices}$$
   - For a single SMB processing 50 auto-eligible bills/month at a flat 10% audit rate (5 audited bills/month), reaching `n = 200` would take **40 months**!
   - **Our Solution (Two-Level Gating):**
     - **Level 1 (Cohort-Pooled Sequential E-Process):** Pools blind-canary audits across **15–20 beta SMBs** (~2,000 invoices/month × 20% initial canary = **400 audited invoices/month**), clearing `n = 200` within **15 days** with zero peeking bias (`packages/trust-kernel/src/rollout/e-process.ts`).
     - **Level 2 (Per-Vendor Micro-Graduation + Instant Circuit Breaker):** Lets individual SMBs safely unlock Stage 3 on repeat low-dollar vendors (`<\$500`) after **`n = 20` clean invoices** (`Week 2–3` value!), guarded by an instant 1-error demotion circuit breaker.

### Automated Pre-Launch Simulation & Formal Verification Proof (`npm run eval` & `npm run verify-proofs`)
Before shipping a single live pixel to users, we prove our trust kernel & rollout gates across **two independent layers** — combining Monte Carlo / adversarial evals with a **formal state-space verification + planted-bug mutation architecture** adapted from our prior autonomous-engineering verifier (`Night Shift`):

1. **Adversarial & Monte Carlo Eval Suite ([`packages/trust-kernel/evals/eval-report.json`](./packages/trust-kernel/evals/eval-report.json), `npm run eval`):**
   - **60 / 60 scenarios passed (`100%`)** · **`0` unsafe auto-approvals** (across both 60 scenarios and all 1,000 Monte Carlo invoices)
   - **`0` Shadow fail-open violations** · **`40 / 40` fraud / BEC / prompt-injection / structuring attacks blocked (`100%`)**
   - **`6 / 6` legitimate `Tr=3` searchable scanned PDFs allowed (`100%`)** · **`0` false kills at `k = 0` (`n = 1..60`)**
   - **Final E-Process Verdict:** `PROMOTE` (`Silent Error UCB 0.651% < 1.5%`) · **Simulated Verification Time Reduction:** **`64%`** (`4,200 min → 1,511.9 min`)

2. **Exhaustive BFS Model Checker, Planted-Bug Mutation Audit & Runtime Conformance Witness ([`packages/trust-kernel/evals/formal-proof-report.json`](./packages/trust-kernel/evals/formal-proof-report.json), `npm run verify-proofs`):**
   - **Exhaustive BFS Protocol Model Checker (`packages/trust-kernel/src/verification/model-checker.ts`):** Explores all **350 reachable rollout & payout states** and **2,067 transitions** (`truncated = false`) across `shadow → assisted_review → selective_auto_approve → rollback`, proving **7 / 7 safety & liveness invariants with 0 counterexamples**:
     - `INV-1` Fail-Closed Shadow Dominance · `INV-2` BEC Remit-To Bank Hard Block · `INV-3` High-Stakes `>=$1,000` Cap Soundness · `INV-4` Blind Canary Holdout Non-Bypass · `INV-5` Stale-Authorization `409` CAS Integrity · `INV-6` Instant Vendor Circuit Breaker · `INV-7` E-Process Zero False-Kill at `k = 0`.
   - **Planted-Bug Mutation Proof (Non-Circularity Check):** Intentionally injects **6 concrete protocol bugs** (`shadow_fail_open`, `bec_bank_bypass`, `high_stakes_cap_bypass`, `canary_holdout_skipped`, `circuit_breaker_ignored`, `inverted_ucb_kill_rule`) and verifies the model checker catches **6 / 6** with minimal counterexample traces — proving the verifier actually fails when a safety invariant is broken.
   - **Exhaustive Proof-to-Runtime Conformance Witness (`packages/trust-kernel/src/verification/conformance.ts`):** Exhaustively evaluates the live runtime `failClosedShadow` + `evaluatePolicyDecision` kernel over all **`2^10 = 1,024` Boolean safety-flag combinations × 4 rollout stages (`shadow`, `assisted_review`, `selective_auto_approve`, `halted`) = `4,096 / 4,096` equations passed (`0` violations)**, recording SHA-256 hashes of all verified source modules.
   - *(Honest scope boundary: these formal checks prove the modeled state-machine transitions and finite 10-flag policy grid are sound against the live TypeScript kernel; live-world OCR accuracy and user retention still require the 14-day Blind Shadow & Week-3 cohort experiment defined in Sections 1–3.)*
