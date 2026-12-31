# ProofLedger AP — Solving the Week-3 AI Trust Cliff

> **AntBox Product Intern Take-Home Assignment (KIIT 2028 Batch)**  
> **Target Persona:** SMB Finance & Ops Managers reviewing vendor invoices (10–250 employees, 15–150 invoices/week)  
> **Sprint Constraint:** 1 AI Engineer + 1 Full-Stack Engineer · One 4-Week Sprint

---

## Live Links (Zero Login Required)

- **Live Clickable Prototype (`ProofLedger AP`):** **https://proofledger-ap.vercel.app**
- **Live Part A Research Survey Instrument:** **https://everyday-work-study.vercel.app**
- **Live Public Read-Only Research Dashboard (Rolling Responses, Pre-Registered A1–A4 Checks & CSV/JSON Exports):** **https://everyday-work-study.vercel.app/results**

![ProofLedger AP Split-Pane Review Cockpit](./assets/prototype/proofledger_review_cockpit.png)

---

## Submission Navigation (Files `01` to `05` + `/assets`)

| File | Part | Marks Scope | Summary |
|---|---|---|---|
| **[`01_user_research.md`](./01_user_research.md)** | **Part A** | 20 (Must-Have) | Real primary responses collected via our live pre-registered survey ([instrument](https://everyday-work-study.vercel.app) + [live public results dashboard](https://everyday-work-study.vercel.app/results) + snapshot in [`assets/research/primary_responses_anonymised.json`](./assets/research/primary_responses_anonymised.json)), exact verbatim quotes (`R03`, `R04`, `R05`), active screener proof (`R06`), and 2 genuine **Assumptions Invalidated**. Zero fabricated research. |
| **[`02_competitive_teardown.md`](./02_competitive_teardown.md)** | **Part B + Stretch** | 10 + 10 = 20 | Live hands-on teardown of **3 real tools** (**ChatGPT**, **Nanonets Invoice OCR**, and **BILL.com AP**) on 2 realistic SMB invoice tasks, with real screenshots in [`assets/competitive/`](./assets/competitive/) — including Nanonets' live `1 × 2 = 12` / `97.25 vs 97.5` silent math failure. |
| **[`03_prd_and_strategy.md`](./03_prd_and_strategy.md)** | **Part C + Stretch** | 20 + 10 = 30 | Sharp SMB AP segment & JTBD, 3-feature 4-week sprint scope, 4-feature Anti-Roadmap, and **6-case AI Failure Matrix** (4 mandatory + 2 Stretch: `>8s` slow latency + missing data). |
| *`04_usability_and_iteration.md`* | *Stretch (Skipped)* | — | *Intentionally skipped per brief instructions ("04 is Stretch, so skip it if you don't do it") — the 30/30 Stretch cap is already covered by our 3rd competitor teardown (+10), 2 extra failure-matrix cases (+10), and full 3-stage rollout with sample-size math (+10).* |
| **[`05_metrics_and_experiment.md`](./05_metrics_and_experiment.md)** | **Part E + Stretch** | 5 + 10 = 15 | North Star, Activation, Retention, 2 AI Guardrails (Override Rate + QA-Sampled Silent Error Rate), **Shadow Mode → Assisted Review** ship-or-kill rule (fixed UCB-to-Promote / LCB-or-Circuit-Breaker-to-Kill math), and full 3-stage rollout (`Shadow → Assisted → Selective Auto-Approve`) with two-level cohort + per-vendor micro-graduation sample-size logic. |
| **[`/assets`](./assets/)** | **Evidence & Screenshots** | — | Raw anonymised primary survey JSON (`assets/research/`), real competitor screenshots (`assets/competitive/`), and live prototype verification screenshots (`assets/prototype/`). |

---

## Engineering & Prototype Highlights (`Part D` — 15 Marks)

Unlike static chat wrappers, **ProofLedger AP** is backed by an **isomorphic, tested TypeScript trust kernel** (`packages/trust-kernel/`) wired directly into our Next.js 15 frontend (`apps/web/`):

1. **Zero-Write LLM Boundary & Deterministic Financial Math:** Integer minor-unit currency arithmetic (`decimal.js` + ISO-4217 `currency-codes`), mandatory `subtotal + tax == total` checksum, cumulative 3-way PO/Receipt matching, rolling 24h `$2,500` anti-structuring cap, fuzzy near-duplicate checks, and non-waivable **BEC Remit-To Bank Hash verification**.
2. **Differential PDF-vs-Vision Injection Shield:** Allows legitimate `Tr=3` searchable scanned PDFs while blocking hidden-text prompt injections (`#INV-2044`).
3. **Fail-Closed Policy Engine & Cryptographic `actionDigest`:** Pure-TS `failClosedShadow()` guarantees Shadow Mode never yields `approved`; composite RFC-8785 JCS SHA-256 `actionDigest` fails closed with `409 STALE_AUTHORIZATION` if PO, vendor bank, or policy drifts mid-flight.
4. **Tamper-Evident Audit Ledger & Exact Finite-Sample E-Process:** Append-only SHA-256 hash chain + HMAC checkpoints (+ real Node `node:sqlite` `BEFORE UPDATE`/`BEFORE DELETE` immutability trigger tests) + Beta-Binomial mixture e-process with zero variance collapse at `k = 0`.
5. **7 Clickable Scenarios in the Live App (`https://proofledger-ap.vercel.app`):**
   - **Day-1 `<2 min` Zero-Integration Onboarding** with live timer
   - `#INV-2041` (`$640.00`): High-confidence `Tr=3` PDF with clickable green bounding-box citations
   - `#INV-2042` (`$890.00` → `$840.00`): Blurry `41%` OCR scan + zoomed crop magnifier + live `<1ms` inline edit & checksum fix
   - `#INV-2043` (`$780.00`): Side-by-side Vendor MSA vs. Global Finance Policy conflict diff
   - `#INV-2044` (`$4,850.00`): Neutralized prompt injection + selective 1-second cognitive-forcing `>$1,000` gate
   - `#INV-2045` (`$520.00`): Missing Goods Receipt parked cleanly in `AWAITING_DATA` with 1-click warehouse request
   - `#INV-2046` (`$415.00`): `>8s` Latency SLA breach degraded cleanly via `AbortController` to fast-OCR draft
   - `#INV-2047` (`$480.00`): Sub-`$1k` BEC vendor bank-account hijack hard-blocked at Tier 0
   - **Trust Lab Drawer:** 1-click triggers for `409 STALE_AUTHORIZATION`, `1-Bit Ledger Tamper`, `Split-Invoice Structuring`, `Instant Circuit Breaker`, `Tier 1B GL Rule Distillation`, and optional BYOK Gemini/OpenAI live extraction.

---

## Automated Verification & Eval Scorecard

Run locally from the repository root (`Node >= 22`, tested on `Node v26.7.0`):

```bash
npm install
npm run typecheck     # tsc --noEmit across @proofledger/trust-kernel & @proofledger/web -> 0 errors
npm test              # 7 test files, 29/29 passing (incl. SQLite triggers + formal proofs)
npm run eval          # 60/60 adversarial scenarios + 1,000-invoice Monte Carlo simulation
npm run verify-proofs # Exhaustive BFS model check (350 states, 7/7 invariants) + 6/6 planted bugs + 4,096/4,096 runtime equations
npm run build         # Next.js 15 static export (apps/web/out)
node --test apps/survey/test/survey-engine.test.mjs  # 6/6 Part A survey routing & CSV tests
```

- **Unit, Safety & Formal Verification Tests:** `29 / 29` passing (`@proofledger/trust-kernel`) + `6 / 6` passing (`@proofledger/survey`)
- **Formal Proofs (`packages/trust-kernel/evals/formal-proof-report.json`):** `350` states / `2,067` transitions exhaustively checked (`7 / 7` invariants, `0` counterexamples) · `6 / 6` planted protocol bugs caught · `4,096 / 4,096` exhaustive runtime conformance equations passed (`2^10` flags × 4 stages)
- **Adversarial & Monte Carlo Eval (`packages/trust-kernel/evals/eval-report.json`):** `60 / 60` passed · **`0` unsafe auto-approvals** (across 60 scenarios + 1,000 Monte Carlo invoices) · **`0` Shadow fail-open violations** · **`40 / 40` fraud/BEC/injection attacks blocked** · **`6 / 6` legitimate `Tr=3` PDFs allowed** · **`0` false kills at `k = 0`** · **`64%` simulated verification time reduction**.
