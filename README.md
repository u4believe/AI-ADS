# Craft — MVP

The MVP from [the specification](AI%20Ads%20Platform%20—%20MVP%20Specification%20and%20Build%20Steps.md): a Nigerian business owner goes from a short interview to a complete, ready-to-publish Meta campaign package, and onto an ad account they own. The `platform` MCP server from [the MCP design](AI%20Ads%20Platform%20—%20MCP%20Design.md) is part of it.

TypeScript throughout. Next.js 16 web app, Postgres with pgvector, a job queue in Postgres, Paystack, Claude through one AI gateway. Needs Node 24+ and Docker.

## Run it locally

```bash
npm install
npm run db:up            # Postgres with pgvector on port 5433
npm run seed             # a demo business, starter patterns, one swipe-file ad
npm test                 # 24 tests: tools, safety rules, billing, ledger, gateway, pipeline, MCP
```

Then, in two terminals:

```bash
# Terminal 1 — the web app
AIADS_DEV_FAKE_PAYMENTS=1 npm run dev             # http://localhost:3000

# Terminal 2 — the worker that writes campaigns
ANTHROPIC_API_KEY=sk-ant-... npm run worker        # real campaigns from Claude
AIADS_FAKE_AI=1 npm run worker                     # or: fake text, no key, no cost — to click through the screens
```

Log in with any email: until an email provider is chosen, the one-time code is printed in terminal 1. To open the back office, log in once, then `npm run owner -- make-admin you@example.com`.

**Try the AI on the test set** (build step 5) — ten made-up Nigerian businesses, run through a stage and checked automatically:

```bash
npm run testset -- offers --fake     # wiring only, free
ANTHROPIC_API_KEY=... npm run testset -- offers                 # real, costs money; prints the total
ANTHROPIC_API_KEY=... npm run testset -- hooks --only ts_jollof,ts_shea
```

**From Claude Code:** `.mcp.json` registers the `platform` server as `aiads-platform`. Approve it, then run the `start_a_campaign` prompt; approve offers and angles with `npm run owner -- approve-offer …` as the owner.

Settings are listed in `.env.example`.

## How it fits together

```
  Owner's browser ──► Next.js screens ──► server actions ──┐
                                                           ├──► the gate (src/core/gate.ts) ──► tools ──► Postgres
  Claude via MCP ──► MCP server (src/mcp) ─────────────────┤
                                                           │
  Worker (npm run worker) ──► pipeline stages ─────────────┘
          │  Strategist, Copywriter, Critic: each saves under its own role
          └──► AI gateway ──► Claude          (every call logged, costed to the ledger, capped per plan)
```

Every write — from a screen, an agent or Claude over MCP — goes through the same gate, so the safety rules hold everywhere: the business comes from the login, each caller has its own short tool list, only the owner's screen can approve, repeated requests do nothing twice, near-copies are refused, and every call is logged in a table the database will not let anyone edit.

## Where things are

| Path | What |
| --- | --- |
| `src/app/` | The screens (section 4): landing and pricing, login, plan and payment, interview, margin check, offer, angles, hooks, package, ad account, publish guide, dashboard, settings, back office |
| `src/web/` | Server actions, session, shared UI |
| `src/core/gate.ts` | The gate: per-caller tool lists, plan and usage checks, request IDs, the call log |
| `src/core/tools/` | The 25 `platform` tools |
| `src/core/pipeline/` | Stage prompts, the stages, the job queue |
| `src/core/ai/` | The AI gateway, the Claude provider, the stand-in model |
| `src/core/ledger.ts`, `billing.ts` | Double-entry ledger, Paystack |
| `src/core/auth.ts` | One-time-code login, sessions, delete my data |
| `src/core/interview.ts` | The interview questions, branching by business type, and the margin rule |
| `src/worker.ts` | Runs queued stages |
| `src/testset/` | The ten test businesses and the checks |
| `src/mcp/` | The MCP server, the owner command line, the tool-list generator |
| `migrations/` | The database. Applied on start |
| `content/` | Annotation guidelines, policy rules, business-type profiles, publish guide. Read on every call: edit here once |
| `docs/tool-list.md` | Every tool, generated from the code by `npm run docs` |

## Build steps: where each one stands

| # | Step | State |
| --- | --- | --- |
| 1 | Skeleton, login, one business per user | Done locally. Not deployed |
| 2 | Ledger and billing | Done. Same webhook twice changes nothing; the database refuses unbalanced or edited ledger rows. Tested with a simulated Paystack; not yet against Paystack's test mode |
| 3 | AI gateway | Done. Model per task, every request logged with prompt version and cost, cost posted to the ledger, cap per plan, failover to a backup provider |
| 4 | Scope guard | Done, on Haiku in front of the first stage. Not yet run against real phrases |
| 5 | Test set and checks | Done. Ten businesses, automatic checks per stage |
| 6 | Interview | Done, typed. Voice: the browser's own dictation (Chrome on Android) |
| 7–11 | Offers, angles, hooks and critic, copy, tracking plan | Done, as the spec describes. **Prompts never yet run against Claude** |
| 12 | Pattern library | Tools and storage done; the pgvector column exists but no embeddings or retrieval by similarity yet |
| 13 | Package and publish guide | Done: web package with copy buttons, PDF download, guide |
| 14 | Ad account setup | Path A wizard and Path B form done; Facebook connect is a switched-off button |
| 15 | Back office | Done: clients, packages, AI cost per client and per package, failed runs, run-on-behalf |

## Not done, and placeholders to replace

- **No real model run yet.** All AI stages were tested with a stand-in model. Run the test set against Claude next; expect to tune the prompts in `src/core/pipeline/prompts.ts`.
- **Content is starter draft:** guidelines, policy rules (not Meta's policy text), business-type numbers, publish guide, and five seeded patterns.
- **Placeholders:** plan prices (₦15,000 and ₦35,000) and AI caps ($5 and $15) in `migrations/001_init.sql`; the "ads unlikely to pay" margin threshold (₦3,000); the three first business types (open questions 1 and 2).
- **Login codes are printed, not sent.** No email or SMS provider is wired; phone login is not built (open question 3).
- **Voice:** recordings are not stored or transcribed on the server; that needs a speech-to-text provider and file storage.
- **One model provider.** The gateway fails over to a backup, but only Claude is implemented.
- **PDFs** are built on request, plain text layout, not kept in file storage.
- **Facebook connect, pattern embeddings, daily backups, error alerts, deployment:** not built.
# AI-ADS
