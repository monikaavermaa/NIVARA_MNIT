# NIVARA — Trust & Risk Intelligence Layer for Tokenised Real-World Assets

> **Before an investor trusts a tokenised asset, Nivara challenges the evidence behind it.**

Hackathon prototype for **Problem Statement 3.5 — Tokenised Micro-Investing and Digital Assets Wallet**.
It tokenises fractional ownership of sample assets (real estate, digital gold, bonds) with a wallet, a simple
marketplace, accounts and identity KYC. On top of that core it adds **Nivara**, an evidence-centred risk layer
that detects double-pledged collateral, reused documents, backing shortfalls and cross-asset dependencies
before anyone buys.

**All data is DEMO / SYNTHETIC. Testnet only. No real money. Not investment, legal or audit advice. Not a credit rating.**

---

## What's in the box

| Area | What it does | Where |
|---|---|---|
| PS 3.5 core | ERC-1155 fractional tokens, KYC registry, tINR test stablecoin, primary + secondary market, guardian pause | `contracts/` (Solidity + Hardhat, 12 tests) |
| Wallet + KYC + marketplace | One wallet per account, identity KYC (below), tier limits, random-forest buy eligibility, instant sell-back with daily limits, portfolio chart; MetaMask testnet panel when deployed | `/market` |
| Collateral intelligence engine | 14 deterministic, explainable rules (exact collision, document hash/number reuse, custody overlap, fuzzy identity, claim overlap, undisclosed encumbrance, supply-vs-backing, cross-asset dependency, staleness, missing evidence, coupon delay, concentration, maturity wall) | `app/src/lib/engine.ts` |
| Evidence registry | SHA-256 fingerprinting, provenance, validity dates, 8-state status ladder, challenge/review workflow, append-only history | `/evidence` |
| Evidence Health (prototype) | 7 separate dimensions, published formula and weights; UNKNOWN lowers coverage, never counts as safe | asset pages |
| Dependency graph | Generated from stored relationships; incident traversal with exact path explanations | `/graph` |
| Adversarial lab | 8 deterministic scenarios on an in-memory copy, saved + replayable with result hashes | `/lab` |
| Liquidity lab | Walks a simulated order book: depth, spread, slippage, unfilled quantity, queue | `/liquidity` |
| Audit | Append-only (DB triggers) and hash-chained audit log; incident report export (.md / .json) | `/audit`, findings |
| Buy eligibility (random forest) | Before every order a **random forest** (60 CART trees, Gini splits, bootstrap + random feature subsets — implemented from scratch, no ML library) decides if this investor may place this order. Inputs: age (from Aadhaar), risk profile (questionnaire), KYC tier, the asset's risk tier and lock-in, serious open alerts, evidence health, and the order's share of the wallet, portfolio concentration and yearly-limit use. Each decision is explained by per-feature path contributions, so a refusal lists the reasons ("This asset is very high risk (5/5) — above your Conservative profile (1/5)"). Refusals are enforced server-side with no override. Trained on **synthetic** orders labelled by an expert suitability policy (4% label noise): 98.9% held-out accuracy, refusal precision 99.5% / recall 98.6%. Retrain with `npm run ml:eligibility` | `/market`, `app/src/lib/eligibility.ts`, `app/src/lib/eligibility-model.json` |
| Identity KYC (Aadhaar + face + age) | Investor authorises verification → Aadhaar (Verhoeff-checked number, OTP — **simulated**, no UIDAI access) → live selfie compared with the Aadhaar card photo (OpenCV YuNet + SFace) and age-estimated (OpenCV DNN age model, Levi & Hassner) so a minor can't use an adult's card → PAN + risk questionnaire. DOB under 18 is rejected; borderline age goes to an admin reviewer. Only masked/hashed identifiers and scores are stored — never images, full Aadhaar, name or DOB | `/kyc`, `app/src/lib/kyc.ts`, `app/src/lib/faceKyc.ts` |
| Accounts & KYC-first access | Email + password sign-up/sign-in (scrypt hashes, httpOnly session cookie). Only real addresses are accepted: strict format check (sign-up and sign-in), typo hints, disposable-domain block (built-in list + live Kickbox Open API) and an MX lookup (Google DNS-over-HTTPS). Then the user must prove they own the inbox: a 6-digit code is emailed (Brevo or Resend API — set `BREVO_API_KEY` or `RESEND_API_KEY` + `MAIL_FROM`; unset = printed in the server terminal) and no session exists until it's entered (10-min expiry, 5 tries, bound to the requesting browser). Middleware sends signed-out visitors to sign-in and unverified users to KYC — nothing else opens until identity is verified. Every trading/KYC API acts only on the signed-in user's own wallet. Demo logins: `asha@demo.in`, `ravi@demo.in`, `meera@demo.in` / `Demo@1234` | `/signup`, `/signin`, `app/src/middleware.ts`, `app/src/lib/auth.ts` |
| Payments, sell-back & receipts | **Add money** through Razorpay Checkout in test mode (set `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` to `rzp_test_` keys; the server verifies the HMAC signature and re-fetches the payment before crediting) or, with no keys, a built-in demo checkout (UPI / card / net banking). **Sell** always goes to the *Nivara Liquidity Reserve* (instant platform buy-back at market value − 2%) and the confirm dialog says so before you commit. **Withdraw** to a UPI ID or bank account (simulated payout with a UTR). Every buy, sell, deposit and withdrawal issues a numbered receipt (NIV-YYYY-NNNNNN) naming both parties, with a SHA-256 fingerprint sealed in the audit log — **Verify receipt** re-checks it, **Download / print** saves it as PDF. | `/market`, `/receipts`, `app/src/lib/payments.ts` |
| Age-aware suitability model | After the face check, a **trained** softmax model (per age band 18–25 … 60+) picks the 5 questions most predictive at that age (permutation importance) and scores the answers into the 1–5 risk profile. Trained on **synthetic** investors by `npm run ml:train`; weights in `app/src/lib/risk-model.json` | `app/src/lib/riskModel.ts`, `app/scripts/tools.ts (train)` |
| Liquidity reserve, sell-back & withdrawal limits | On every purchase the platform sets aside 5% (from its own side) into an append-only reserve ledger; the investor still gets full value. Sells are instant buy-backs from the reserve at market value (NAV) − 2%; the 2% stays in the reserve. So the reserve can never be drained: each investor can sell back at most **10% of the reserve per day (max ₹50,000)** — the limit shrinks automatically when the reserve is low — and buy-backs stop before the reserve falls below **₹10,000**. Bank/UPI withdrawals are capped at **₹1,00,000 per investor per day**. Limits are shown as "₹X of ₹Y left today" | `/market`, `app/src/lib/db.ts` (reserve section) |
| AI Assistant | Provider-agnostic (Anthropic / OpenAI-compatible) with deterministic English + Hinglish fallback. Explains findings and assets in plain English or Hinglish. Rewords facts; never computes numbers or acts | asset + finding pages |

## Quick start (local, ~3 minutes)

Requirements: **Node.js 22.13 or newer** (22 LTS / 24 LTS), npm. No database server and no native build tools needed — the app uses Node's built-in `node:sqlite`. Node prints a one-line `ExperimentalWarning: SQLite is an experimental feature`; that is expected.

```bash
# 1. Web app (API + UI)
cd app
npm install
cp .env.example .env.local        # optional: edit admin passphrase / LLM / chain settings
npm run models:download            # ~85 MB of OpenCV models for the KYC face/age check (one-time)
npm run dev                        # http://localhost:3000
```

The database (`app/data/nivara.db`) is created and seeded automatically on first request, followed by an initial scan.

```bash
# 2. Smart contracts
cd contracts
npm install
npm test                           # 12 Hardhat tests (KYC gate, duplicate collateral, max supply, guardian pause, market)
```

### All commands

| Task | Command (from folder) |
|---|---|
| Dev server | `app: npm run dev` |
| Production build / start | `app: npm run build && npm start` |
| Type-check | `app: npm run typecheck` |
| Unit + integration tests (50) | `app: npm test` |
| Download KYC face/age models | `app: npm run models:download` |
| Retrain the age-aware questionnaire model | `app: npm run ml:train` |
| Retrain the buy-eligibility random forest | `app: npm run ml:eligibility` |
| Reset demo data (CLI) | `app: npm run db:reset` (or **More tools → Settings → Reset demo data** with the admin passphrase) |
| Contract tests | `contracts: npm test` |
| Local chain + deploy | `contracts: npm run node` then `npm run deploy:local` |
| Testnet deploy | `contracts: npm run deploy:sepolia` (or `deploy:amoy`) |

**Migrations:** the schema is applied idempotently at start-up (`CREATE TABLE IF NOT EXISTS`, see `SCHEMA_SQL` in `app/src/lib/db.ts`). Delete `app/data/` or use reset to rebuild from scratch.

**Reset:** archives the current database (including its append-only audit log) to `app/data/archive/` and loads a fresh synthetic seed. Nothing is edited in place.

## Enabling the real testnet path (optional, P2)

1. In `contracts/.env`: `SEPOLIA_RPC_URL`, `DEPLOYER_PRIVATE_KEY` (a fresh testnet-only key with Sepolia ETH), optional `ETHERSCAN_API_KEY`.
2. `cd contracts && npm run deploy:sepolia` → writes `app/src/config/deployment.11155111.json` (addresses + ABIs).
3. In `app/.env.local`: `NEXT_PUBLIC_CHAIN_ID=11155111`, `RPC_URL=<same RPC>`.
4. Verify a wallet on-chain: call `KYCRegistry.setVerified(address, 1, expiryUnix, hash)` from the deployer (e.g. Hardhat console).
5. Restart the app. `/market` shows the MetaMask panel.

## The 3-minute judge demo

See the demo script in [`docs/HACKATHON.md`](docs/HACKATHON.md#3-minute-judge-demo). Short version: sign in as `asha@demo.in` / `Demo@1234` → open *Kanak Digital Gold — Pool A* → inspect custody evidence → **Introduce conflicting series** → **Run Nivara scan** → open the new CRITICAL collision (exact matched fields + 13,000 g vs 10,000 g calculation) → **Trace affected entities** on the Risk map → run a scenario in the lab. Then, as Asha (Conservative), try **Buy JOFA** (very high risk) → the random forest says *Not eligible* and lists why → buy 10 **KGA** instead → eligible → receipt.

## Architecture

```
app/ (Next.js 15, React 19, TypeScript, Tailwind)
  src/lib/db.ts            SQLite (built-in node:sqlite), schema + append-only triggers, audit chain, reserve + limits
  src/lib/seed.ts          synthetic dataset (11 assets, 11 series, 14 claims, 42 evidence, 3 wallets)
  src/lib/engine.ts        snapshot loader, 14 deterministic rules, scan persistence
  src/lib/analysis.ts      Evidence Health, risk-map graph + traversal, scenarios, order-book walk
  src/lib/services.ts      mutations (evidence workflow, trades, eligibility gate) — all audited
  src/lib/eligibility.ts   random forest (training + inference + explanations); model in eligibility-model.json
  src/lib/payments.ts      add money (Razorpay test / demo checkout), withdrawals, receipts
  src/lib/auth.ts · kyc.ts accounts + email codes, identity KYC with OpenCV face match + age check
  src/lib/riskModel.ts     age-aware questionnaire model (trained weights in risk-model.json)
  src/lib/suitability.ts   risk labels + asset risk tier (lock-in, volatility)
  src/lib/ai.ts            LLM adapter + deterministic templates
  src/middleware.ts        sign-in → KYC → app access order
  src/app/api/[...path]/route.ts   the whole REST API in one table (zod validation, { ok, data | error } responses)
  src/app/**               UI pages
contracts/ (Solidity 0.8.24, OpenZeppelin 5, Hardhat 2)
  KYCRegistry · TestINR (ERC-20) · NivaraAssetToken (ERC-1155) · FractionalMarket
docs/HACKATHON.md   PS traceability · demo script · known limitations
```

Design choices worth knowing:
- **Determinism:** rules are pure functions of a snapshot + as-of date. Scans store an input hash; scenarios store input + result hashes and can be replayed.
- **Truth rules:** a match is a *POTENTIAL CONFLICT*; fuzzy matches are *POSSIBLE*; missing evidence is *UNKNOWN / NOT PROVIDED*; a hash proves file identity, not truth. No finding title ever says "fraud" (tested).
- **SQLite (Node's built-in `node:sqlite`) instead of Postgres/Prisma:** zero setup, no engine downloads and no native compile on Windows/macOS/Linux — important for a 24-hour build. The schema is plain relational SQL and ports directly to Postgres.

## Security notes

- Secrets live in env files (`.env*` are git-ignored). The frontend never sees private keys.
- Passwords are scrypt-hashed; sessions are random tokens stored only as SHA-256 in an httpOnly cookie. Investor APIs act only on the signed-in user's own wallet and KYC session.
- KYC stores no images, full Aadhaar number, name or date of birth — only a mask, salted hashes, the derived age and match scores (set `KYC_HASH_SALT`).
- Admin-only actions (attest/reject evidence, resolve challenges, KYC review, demo reset) require `ADMIN_PASSPHRASE` (**change the demo default `nivara-admin`**).
- Uploads: type allow-list (PDF/PNG/JPEG/TXT/JSON/CSV), 5 MB cap, sanitised filenames, served as attachments.
- Inputs validated with zod; free text stripped of control characters; rate limits on sign-in, payments, AI explain and faucet.
- Audit log and evidence history are append-only at the database level (UPDATE/DELETE triggers abort).

## Screenshots

![Home](docs/screenshots/home.png)

## Putting it on GitHub

Only source code is committed (72 files, ~1.8 MB). `node_modules`, `.next`, `app/data`, `app/models` and contract build output are
git-ignored and are recreated by `npm install`, `npm run build` and `npm run models:download`.

- **GitHub Desktop or git (recommended, no limits):** create a repository, add this folder, commit, publish. `.gitignore` already excludes the generated folders.
- **Upload in the browser:** GitHub accepts up to 100 files per upload — first delete `app/node_modules`, `app/.next`, `app/data`, `app/models`, `contracts/node_modules`, `contracts/artifacts` and `contracts/cache` from a copy of the folder (or use the ready-made clean copy `nivara-github/` next to this folder), then drag the remaining folder contents onto **Add file → Upload files**.
