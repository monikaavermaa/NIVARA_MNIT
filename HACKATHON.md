# Nivara — hackathon guide

Three parts: [problem-statement traceability](#problem-statement-traceability--ps-35), the [3-minute demo script](#3-minute-judge-demo) and [known limitations](#known-limitations).

## Problem-statement traceability — PS 3.5

Source: PS 3.5 *Tokenised Micro-Investing and Digital Assets Wallet* (text supplied by the team).
**Action for the team:** if the organisers publish a judging rubric or extra mandatory items, add them as rows below.

Status key: **DONE** = implemented and covered by an automated test or the E2E run · **READY** = implemented, needs your keys/network to run · **PARTIAL** = implemented with a stated limitation.

| # | Requirement (from PS 3.5) | How Nivara meets it | Evidence | Status |
|---|---|---|---|---|
| 1 | Problem: high minimum ticket sizes keep ordinary people out of bonds, gold and real estate | Fractional units: gold 0.01 g (₹78 DEMO), office unit 1/10,000 share (₹2,500), bond wrapper ₹1,000 face | `app/src/lib/seed.ts` (SERIES), `/market` | DONE |
| 2 | Target users: retail investors, young savers | Email/password accounts; identity KYC before anything else (Aadhaar with simulated OTP, OpenCV selfie-vs-card face match and 18+ age check); age-aware questionnaire from a trained model sets the 1–5 risk profile; BASIC (₹50,000/yr) and FULL (₹10,00,000/yr) tiers; a random-forest model decides buy eligibility for every order and explains refusals; plain-language explainer in English/Hinglish | `lib/auth.ts`, `lib/kyc.ts`, `lib/riskModel.ts`, `lib/eligibility.ts`, `services.ts` (`submitKyc`, `buy`, `preTradeCheck`), tests in `nivara.test.ts` | DONE (Aadhaar OTP simulated) |
| 3 | Target users: fintech startups | Reusable contracts (KYC registry, ERC-1155 token with compliance hook) + documented REST API (one route table, ~60 endpoints) for accounts, KYC, risk scans, evidence, findings and trading | `contracts/contracts/*`, `app/src/app/api/[...path]/route.ts` | DONE |
| 4 | Prototype that tokenises fractional ownership of a sample asset **on a testnet** | `NivaraAssetToken` (ERC-1155): one id per asset series, max supply, issuer role; deploy script for Sepolia / Amoy writes addresses + ABIs to the app | `contracts/scripts/deploy.js`, 12 Hardhat tests | READY — run `npm run deploy:sepolia` with your RPC + testnet key |
| 5 | A wallet | (a) MetaMask panel: connect, switch chain, faucet tINR, buy on-chain (enabled when deployed). (b) One simulated custodial wallet per account, with balance, holdings, portfolio chart and trade history | `components/Onchain.tsx`, `components/Market.tsx` | PARTIAL — MetaMask path not exercised in the build sandbox; simulated wallet DONE |
| 6 | A simple marketplace | `FractionalMarket.sol`: primary buy at series price, peer listings with escrow, atomic tINR↔token swap, 0.25% fee. In-app simulated market: buy at NAV (platform sets aside 5% of each purchase into a liquidity reserve); instant sell-back at NAV − 2% paid from that reserve | contract tests "Secondary listings"; E2E buy/sell | DONE |
| 7 | Compliance checks such as KYC simulation | On-chain: `KYCRegistry` + `_update` hook blocks transfers to unverified/frozen/expired wallets. App: identity KYC (masked Aadhaar/PAN, hashes and scores only — no images stored), tier limits, random-forest buy eligibility, acknowledgement of HIGH/CRITICAL alerts, paused-series block, daily sell-back and withdrawal limits | contract tests "KYC compliance"; `nivara.test.ts` | DONE |
| 8 | Stack: Solidity (ERC-20 or ERC-1155) | ERC-1155 asset token + ERC-20 tINR + ERC-5192-style KYC concept documented | `contracts/contracts` | DONE |
| 9 | Stack: Hardhat | Hardhat 2 project, tests, deploy scripts (bundled solcjs so it compiles offline) | `contracts/hardhat.config.js` | DONE |
| 10 | Stack: React | Next.js 15 / React 19 UI | `app/src/app` | DONE |
| 11 | Stack: wallet connection through MetaMask | ethers v6 `BrowserProvider` in `Onchain.tsx` (`invest.tsx`) | code | READY (needs deployment) |
| 12 | Testnet only, no real money | DEMO / SYNTHETIC badge on every page and a sidebar disclaimer; tINR named "no value"; deploy script refuses to write a deployment file for the ephemeral in-process network; risk scores written on-chain only with a signed wallet-ownership proof | `layout.tsx`, `deploy.js`, `chain.ts` | DONE |
| 13 | Bonus: AI assistant that explains risks of each asset in plain language | Asset-level and finding-level explainer; LLM adapter (Anthropic / OpenAI-compatible) with deterministic English + Hinglish templates; AI never computes numbers or triggers actions | `lib/ai.ts`, `/api/assets/[id]/explain`, `/api/findings/[id]/explain` | DONE (template mode); LLM mode READY with your key |

### Beyond the PS (Nivara layer)

| Feature | Status |
|---|---|
| Multi-layer collateral intelligence (14 rules) | DONE — 16 engine tests |
| Evidence registry + challenge workflow | DONE |
| Dependency graph + incident traversal | DONE |
| Adversarial lab (8 scenarios, replayable) | DONE |
| Liquidity crisis lab | DONE |
| Hash-chained append-only audit, incident export | DONE |
| Accounts with KYC-first access (middleware) | DONE — tests + E2E |
| Identity KYC: Aadhaar (simulated OTP) + OpenCV face match + age check | DONE — tests + E2E with real models; no liveness check |
| Age-aware questionnaire (trained softmax model, synthetic data) | DONE — `npm run ml:train` |
| Random-forest buy eligibility (60 trees, explained decisions) | DONE — 98.9% held-out accuracy on synthetic data; 5 tests |
| Reserve sell-back limit (10% of reserve/day, max ₹50,000, ₹10,000 floor) + ₹1,00,000/day withdrawal limit | DONE — 3 tests |
| 5% liquidity reserve + instant sell-back at NAV − 2% | DONE (simulated ledger; not on-chain) |

### Unresolved items

- [ ] Paste the official rubric here and confirm no mandatory item is missing.
- [ ] Deploy to Sepolia/Amoy and record the contract addresses in this file.
- [ ] Exercise the MetaMask flow once on a real browser and testnet before judging.

---

## 3-minute judge demo

**Before you start:** sign in at `/signin` as **asha@demo.in** / `Demo@1234` (or click the Asha demo button), then More tools → Settings → **Reset demo data** (gives a clean, identical state every time) and sign in again. Keep two browser tabs ready: Home and Invest. Admin passphrase: whatever you set in `ADMIN_PASSPHRASE` (demo default `nivara-admin`).

| Time | Do | Say |
|---|---|---|
| 0:00–0:20 | Home page (optional first: sign up a new account to show KYC-first — Aadhaar, live selfie face/age check, age-specific questions) | "Tokenisation digitises a claim. It does not by itself prove the asset exists, that the rights are valid, or that anyone will buy it back. Nivara challenges the evidence behind every token — and it's built on a working PS 3.5 core: fractional ERC-1155 tokens, KYC, wallet and marketplace." |
| 0:20–0:45 | Assets → **Kanak Digital Gold — Pool A** | Show the custodian statement (10,000 g, snapshot 2026-10-15, INDEPENDENTLY ATTESTED fixture), its SHA-256 and **Verify hash**. Point at the reconciliation: 9,000 g tokens vs 10,000 g backing = OK. "Clean." |
| 0:45–1:15 | On the KGA series click **Introduce conflicting series**, then **Check everything now** (Home) | "Another platform just listed tokens citing `gl 2026 0001` — same lot, different formatting." |
| 1:15–1:40 | Open the new **CRITICAL R01 collision** | Exact matched fields: `GL-2026-0001` and `gl 2026 0001` both normalise to `GOLD_LOT:GL20260001`. Calculation: 9,000 + 4,000 = 13,000 g vs 10,000 g declared → 3,000 g (30%) over. "Potential conflict for review — not a fraud label. Here are the limitations and the next action." Click **Explain** (Hinglish) for the investor view. |
| 1:40–2:05 | **Trace affected entities** | Graph from stored relationships: both series, the lot, the custodian, the claims, the demo wallets holding KGA. Right panel lists each path. |
| 2:05–2:30 | More tools → What-if lab → **Liquidity shock**, KGA, 25% | "If a quarter of holders run, the simulated book fills only 28%; the rest queues." Show assumptions; click **Replay** → identical hash. (Alternative: Custodian outage on Bharat Bullion.) |
| 2:30–2:50 | Invest (as **Asha, Conservative 1/5**) → **Buy JOFA** (very high risk) → then 10 **KGA** → confirm → **View receipt** | JOFA: "✗ Not eligible" with the reasons ("very high risk (5/5) — above your Conservative profile (1/5)…"). "A random forest — 60 decision trees trained on investor, asset and order features — decides eligibility and explains itself; there's no override." KGA: "✓ eligible" → bought; the receipt names the seller and is verifiable. Bonus: **Sell** shows the buyer (Nivara Liquidity Reserve) and the daily sell-back limit that protects the reserve. |
| 2:50–3:00 | Audit trail: "chain intact" | "Nivara challenges the evidence behind tokenised assets before trust is assumed." |

### Backup lines for cross-questions

- **Same physical collateral?** We compare stable identifiers from issuer/custodian sources. Without verified source data we only flag a potential conflict; the blockchain alone can't establish physical identity.
- **Does the hash prove the gold exists?** No — only that the file hasn't changed since we recorded it.
- **Isn't this proof-of-reserve?** Reserve attestations exist. Our contribution is combining cross-asset claim mapping, explainable conflict rules, scenario impact propagation and approval-gated controls. We don't claim nothing comparable exists.
- **Liquidity guarantee?** No. In-app sells are instant buy-backs at NAV − 2% from a finite reserve funded by 5% of each purchase — when the reserve is short, larger sells are refused. The What-if lab shows what an open-market exit would look like; tokenisation does not create buyers.
- **Why ML?** The buy gate is a trained random forest, not a single threshold: it weighs age, risk profile, asset risk, alerts, evidence health and order size together, and every refusal comes with the features that drove it. It was trained on synthetic data labelled by an expert policy — a real deployment would retrain it on reviewed decisions. The LLM only rewords findings in plain language and cannot act.
- **Incomplete data?** It shows as UNKNOWN / NOT PROVIDED, lowers coverage, and never counts as safe.
- **Production?** Integrate authorised issuers, custodians, trustees, auditors and registries; add privacy/security controls, independent audits and jurisdiction-specific legal review.

### Other seeded stories to show if time allows

- **Fateh Sagar Villa 7:** two platforms sell 100% + 60% of the same parcel (160%), the encumbrance certificate predates a mortgage securing a Thar bond, and the bond and property tokens share one point of failure (R01, R06, R07, R09).
- **SwarnaChain vs Ratna gold:** same lot, same assay file (identical SHA-256), 6,100 g claimed vs 4,000 g held.
- **Kota Shop 12:** POSSIBLE MATCH by address/coordinates with a different parcel id → human review.
- **THAR 2027 B bond:** coupon paid 21 days late, rating letter stale, wrapper backed ₹85 lakh vs ₹1 crore issued.

---

## Known limitations

This is a 24-hour hackathon prototype, **not** an investment product, legal opinion, audit opinion, credit rating or custody service.

### Data
- Every party, address, identifier, document, valuation and price is synthetic and labelled DEMO. Fixture statuses such as SOURCE_CHECKED or INDEPENDENTLY_ATTESTED are part of the synthetic dataset; no registry, custodian, depository, trustee or auditor is contacted.
- The gold reference price (₹7,800/g) and all NAVs are invented for the demo.
- No live market data: the order book in the Liquidity Lab is seeded around NAV.

### Detection
- Exact matching depends on identifiers as supplied. Normalisation only strips case, spaces and punctuation; it cannot reconcile genuinely different numbering schemes.
- Fuzzy identity (R05) uses address-token Jaccard similarity and coordinate distance. It produces POSSIBLE matches only. No OCR.
- Freshness windows, required-evidence lists and concentration thresholds are prototype defaults, not regulatory rules.
- Evidence Health is a prototype indicator with a published formula. It is not a rating and should not be compared across products.
- A hash proves file integrity, not truth. Blockchain records cannot prove a physical asset exists, that title is valid, that an issuer is solvent, or that an asset is liquid.

### Product types
Real estate, app-based digital gold, Gold ETFs, Electronic Gold Receipts and bonds have distinct legal and operational frameworks. The data model keeps `product_type` separate but does not model each regime's legal rules.

### Blockchain
- Contracts are tested on the Hardhat network (12 tests). Buy eligibility runs off-chain (a random forest can't run in a contract), so the on-chain market enforces KYC but not eligibility. Testnet deployment needs your RPC URL and a testnet-only key; it was not performed in the build environment.
- The MetaMask flows (`/market` testnet panel) are implemented but were not exercised end-to-end in a real browser in the build environment. Rehearse them before judging.
- On-chain KYC verification is an admin call (`KYCRegistry.setVerified`); there is no UI for it.
- The in-app marketplace ledger is SIMULATED (database only) and labelled so.
- No IPFS integration in this build; files are content-addressed by SHA-256 in SQLite.

### Security
- Admin access is a shared passphrase, adequate for a demo only. Production needs real authentication, roles and key management.
- Rate limits are in-memory, per process.
- Uploaded files are stored in SQLite (≤ 5 MB each); there is no malware scanning.

### Legal
Any Indian production deployment needs qualified legal/regulatory review: securities and RWA rules, KYC/AML, custody, data protection and consumer protection. Never upload real personal documents to this demo.
- **KYC face and age checks are a demo, not certified eKYC.** Aadhaar OTP is simulated (real eKYC needs a UIDAI-licensed KUA). The age model predicts coarse buckets (0-2, 4-6, 8-12, 15-20, 25-32 …) and skews with framing, so it only blocks clear minors and sends anything near 18 to a human reviewer. There is no liveness / anti-spoofing check, so a printed photo could pass the selfie step. The Levi & Hassner age model is released for research use; replace it before any commercial use.
- **The age-aware questionnaire model is trained on synthetic investors.** Its accuracy (about 60–68% exact, 98–99% within one risk level) measures how well it recovers the simulator's rules — it is not validated on real people. Retrain on real, consented, labelled data before relying on it.
- **The 5% reserve and 2% sell-back live in the simulated ledger only.** The Solidity `FractionalMarket` still sells via primary sale and peer listings; buy-backs are not on-chain yet. The reserve can run dry — sells larger than it can cover are refused with the maximum it can buy back.
