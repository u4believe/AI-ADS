# Craft — MVP

The MVP from [the specification](AI%20Ads%20Platform%20—%20MVP%20Specification%20and%20Build%20Steps.md): a Nigerian business owner goes from a short interview to a complete, ready-to-publish Meta campaign package, and onto an ad account they own. The `platform` MCP server from [the MCP design](AI%20Ads%20Platform%20—%20MCP%20Design.md) is part of it.

TypeScript throughout. Next.js 16 web app, Postgres with pgvector, a job queue in Postgres, Paystack, Claude through one AI gateway. Needs Node 24+ and Docker.

## Run it locally

```bash
npm install
npm run db:up            # Postgres with pgvector on port 5433
npm run seed             # a demo business, starter patterns, one swipe-file ad
npm test                 # 61 tests: tools, safety rules, billing, ledger, gateway, model routing, ad results, connected Meta accounts, ad library and pattern memory, open-web buying and escrow, pipeline, MCP
```

Then, in two terminals:

```bash
# Terminal 1 — the web app
AIADS_DEV_FAKE_PAYMENTS=1 npm run dev             # http://localhost:3000

# Terminal 2 — the worker that writes campaigns
OPENROUTER_API_KEY=sk-or-... ANTHROPIC_API_KEY=sk-ant-... npm run worker   # real campaigns
AIADS_FAKE_AI=1 npm run worker                     # or: fake text, no key, no cost — to click through the screens
```

On start, the worker prints which model each task runs on, and refuses to start if a model has no provider or no price.

Log in with any email. With no email provider set (the default on your machine), the one-time code is printed in terminal 1 as "Email to …". To open the back office, log in once, then `npm run owner -- make-admin you@example.com`.

**Try the AI on the test set** (build step 5) — fourteen made-up Nigerian businesses, run through a stage and checked automatically. Each run also writes `data/testset/<time>-<stage>.md`: every offer, angle, best hook and a sample ad, for a person to read.

```bash
npm run testset -- offers --fake                       # wiring only, free
npm run testset -- offers                              # production routing, escalation included; real, costs money
npm run testset -- hooks --only ts_jollof,ts_shea
npm run testset -- copy --compare qwen/qwen4-max,claude-opus-5-5   # each business on each model, side by side
```

Real runs need `OPENROUTER_API_KEY` and `ANTHROPIC_API_KEY` exported. The report ends with requests, escalations and cost per finished business for each model.

## Learning from real ad results

Ads Manager exports from the ads creator are imported into the database, matched to a client and type of business through his key sheet ("campaign name → client → type of business"), and turned into benchmarks per business type: what an order, lead or chat actually cost. Owners see their type's benchmark on the margin page, and the offer writer gets it through `get_margin_check`, once three campaigns of that type have results. Every new export updates them.

```bash
npm run import-ads -- drive https://drive.google.com/drive/folders/…   # everything in the shared folder; safe to re-run
npm run import-ads -- results export.csv --account "MY ACCOUNT"        # one file
npm run import-ads -- report                                           # benchmarks, unmatched campaigns, unnamed conversions
```

Or use **Back office → Ad results**: import from Drive, upload a file, give unmatched campaigns their type of business (and price and cost, so profit can be worked out), and name custom conversions. Exports at ad level (with "Ad name") are read too, and are what will let results be tied to individual videos and hooks.

## Buying ads on open websites

**Websites** (owner screen) and 16 `platform` tools let an owner paste a Nigerian news site or blog and learn whether ads can run there, whether its audience looks real, which buying routes its `ads.txt` allows and at what cost; then get a media plan, creative brief and tracking plan, run a weekly fraud audit, and — for direct publisher bookings only, and only once switched on — hold the money in escrow until delivery is measured. Built from the `craft-ads-mcp` design, running behind the same gate as everything else; what changed and why is in [docs/open-web.md](docs/open-web.md). Escrow is off by default (`AIADS_ESCROW_ENABLED`): holding client funds is regulated in Nigeria.

## Connected Meta ad accounts

The ads creator shares his ad accounts with Craft's Meta Business portfolio (read-only, "View performance"), and a system-user token (`META_MARKETING_TOKEN`) lets Craft pull them through the Marketing API. Once a day the worker pulls every connected account: results **per ad, per day** (filed with the Drive imports, so the benchmarks use them), and every ad's words, headline, button and picture or video thumbnail into the ad library. Ads with real results are judged by them, not by how long they ran: profit when the price and cost are known, otherwise cost per result against the benchmark for their type of business. New ads are broken down by the AI the same day, so the memory learns from real winners and losers without anyone exporting anything.

```bash
npm run meta -- accounts                    # the accounts the token can read
npm run meta -- label act_123 "MY ACCONT"   # file its results under the same name as its Drive imports
npm run meta -- sync                        # pull now instead of waiting for the worker
```

Setup steps are in **Back office → Ad results → Connected Meta ad accounts**. Meta gives a new app "Limited access" automatically; reading many businesses' accounts later needs Meta's App Review ("Full access").

## The ad library

Real ads are Craft's memory of how ads work. **Nigerian ads are saved by hand** in **Back office → Ad library**: paste the ad's link from the Meta Ad Library, TikTok Top Ads or Google Ads Transparency, copy its words in, add a screenshot. The AI breaks each one down (hook, offer, angle, structure, why it might work, weak spots), and **Craft learns from every ad automatically**:

- Each breakdown files the ad's hook, offer and angle structures as patterns, merged with ones already known, never in the advertiser's own words.
- Each ad counts as evidence by how long it ran: a **likely winner** after 30+ days running, a **likely loser** if it stopped within 7 days, otherwise unproven. Mark ads "Still running today" or "It has stopped" as you check them; the evidence and every affected pattern update.
- A pattern's strength comes from all its evidence. The offer, angle and hook writers follow the strongest patterns, and are shown patterns seen mostly in losers, with what went wrong in them, as ones not to build on. The Critic scores hooks against both, and against the real reasons Google removed ads (from the reference data).
- Saved hooks and headlines join the near-copy check, so Craft never writes a competitor's words.

The **What Craft has learned** tab lists every pattern with its winners, losers and strength.

No official source has Nigerian commercial ads, so the three importers below are **reference** material (ads shown in Europe): how ads are built, how long they run, why they get removed.

```bash
npm run library -- meta --terms "Lagos,Lekki,naira"      # Meta Ad Library API: Nigerian businesses advertising in the UK/EU
npm run library -- tiktok --terms "Nigeria,Lagos"         # TikTok Commercial Content API (European markets)
npm run library -- google                                 # Google Ads Transparency (BigQuery): Nigerian advertisers' ads, run lengths by topic, removal reasons
npm run library -- analyze                                # AI breakdown of saved ads not yet broken down
npm run library -- report
```

Keys for each are in `.env.example`. BigQuery queries are capped at 25 GB scanned each (`--max-gb`), inside the free 1 TB a month. Breakdowns run as the internal business `craft_internal`, so they are logged and costed like everything else (cap: $50 in total; raise it with `UPDATE plans SET ai_cap_usd_micro = … WHERE code = 'internal'`).

## Which model does what

| Task | Model | Through |
| --- | --- | --- |
| Scope check, offers, angles, hooks, ad copy, tracking plan | Qwen4 Max (`qwen/qwen4-max`) | OpenRouter, only hosts that don't store or train on data |
| Critic (scores the hooks) | Claude Opus 5.5 | Anthropic, directly — so the model judging the hooks didn't write them |
| Escalation, step 1 | Claude Opus 5.5 | Anthropic, directly |
| Escalation, step 2 (the hardest cases) | GPT-6.3 Astra (`openai/gpt-6.3-astra`) | OpenRouter |

**Escalation is a ladder, climbed one step at a time and only as far as needed.** A task moves up — Qwen4 Max → Claude Opus 5.5 → GPT-6.3 Astra — when the model's answer is in the wrong format, it declines, the platform refuses its saved answer again after one retry with the reason (near-copies, repeated titles…), or its provider is down. The Critic, already on Opus, escalates straight to Astra. Set the ladder with `AIADS_ESCALATION_MODELS`. Every escalated request is flagged in the AI log, and the back office shows requests, escalations and cost per model. If one task escalates often, move it to Opus with `AIADS_MODEL_<TASK>`. Kimi K3.1 Pro is priced and can be routed to any task the same way; it has no task by default.

**From Claude Code:** `.mcp.json` registers the `platform` server as `aiads-platform`. Approve it, then run the `start_a_campaign` prompt; approve offers and angles with `npm run owner -- approve-offer …` as the owner.

Settings are listed in `.env.example`.

## Services: core, billing and media

Craft runs as services from this repository: **core** (web app, campaigns), **billing** (plans, Paystack, the
ledger, AI allowances), **media** (creative studio, banners), **connections** (owners' ad accounts and their tokens)
and the **mobile API** (the app's backend). Each has its own Postgres schema and
talks to the others through signed calls and events (Redis Streams). Locally, with `BILLING_URL`, `MEDIA_URL` and
`REDIS_URL` unset, billing and media run inside the web app and worker, so `npm run dev` and `npm run worker` are still
all you need. To run all five apart, as on Railway: `npm run db:up` (Postgres and Redis), then `npm run services`, which
uses the Docker database and touches nothing live. For Railway see [docs/railway.md](docs/railway.md). See also
[docs/architecture.md](docs/architecture.md), and [docs/teams.md](docs/teams.md) for working as a
web team and a mobile team. Service levels are at /admin/sli.

## How it fits together

```
  Owner's browser ──► Next.js screens ──► server actions ──┐
                                                           ├──► the gate (src/core/gate.ts) ──► tools ──► Postgres
  Claude via MCP ──► MCP server (src/mcp) ─────────────────┤
                                                           │
  Worker (npm run worker) ──► pipeline stages ─────────────┘
          │  Strategist, Copywriter, Critic: each saves under its own role
          └──► AI gateway ──► Qwen4 Max via OpenRouter; Claude Opus 5.5 for the Critic and escalation
                              (every call logged, costed to the ledger, capped per plan)
```

Every write — from a screen, an agent or Claude over MCP — goes through the same gate, so the safety rules hold everywhere: the business comes from the login, each caller has its own short tool list, only the owner's screen can approve, repeated requests do nothing twice, near-copies are refused, and every call is logged in a table the database will not let anyone edit.

## Where things are

| Path | What |
| --- | --- |
| `src/app/` | The screens (section 4): landing and pricing, login, plan and payment, interview, margin check, offer, angles, hooks, package, ad account, websites, publish guide, dashboard, settings, back office |
| `src/web/` | Server actions, session, shared UI |
| `src/core/gate.ts` | The gate: per-caller tool lists, plan and usage checks, request IDs, the call log |
| `src/core/tools/` | The `platform` tools (see docs/tool-list.md) |
| `src/core/pipeline/` | Stage prompts, the stages, the job queue |
| `src/core/ai/` | The AI gateway (routing, escalation, prices), the OpenRouter and Claude providers, the stand-in model |
| `src/core/adresults/` | The importer for Ads Manager exports and key sheets, the Drive puller, benchmarks |
| `src/core/openweb/` | Buying on open websites: safe fetching, ads.txt, site scoring, plans, fraud audit, escrow (docs/open-web.md) |
| `src/core/meta/` | Connected Meta ad accounts (read-only Marketing API): daily results per ad and creatives |
| `src/core/library/` | The ad library: saved Nigerian ads, AI breakdowns, the pattern memory (`learn.ts`), and the Meta / TikTok / Google reference importers |
| `src/core/ledger.ts`, `billing.ts` | Double-entry ledger, Paystack |
| `src/core/auth.ts` | One-time-code login, sessions, delete my data |
| `src/core/interview.ts` | The interview questions, branching by business type, and the margin rule |
| `src/worker.ts` | Runs queued stages |
| `src/testset/` | The fourteen test businesses and the checks |
| `src/mcp/` | The MCP server, the owner command line, the tool-list generator |
| `migrations/` | The database. Applied on start |
| `content/` | Annotation guidelines, policy rules, business-type profiles, publish guide. Read on every call: edit here once |
| `docs/tool-list.md` | Every tool, generated from the code by `npm run docs` |

## Build steps: where each one stands

| # | Step | State |
| --- | --- | --- |
| 1 | Skeleton, login, one business per user | Done locally. Not deployed |
| 2 | Ledger and billing | Done. Same webhook twice changes nothing; the database refuses unbalanced or edited ledger rows. Tested with a simulated Paystack; not yet against Paystack's test mode |
| 3 | AI gateway | Done. Model per task (Qwen4 Max through OpenRouter, Claude Opus 5.5 for the Critic and escalation), every request logged with prompt version and cost, cost posted to the ledger, cap per plan, escalation on failed checks and on outages |
| 4 | Scope guard | Done, on Qwen4 Max in front of the first stage. Not yet run against real phrases |
| 5 | Test set and checks | Done. Ten businesses, automatic checks per stage |
| 6 | Interview | Done, typed. Voice: the browser's own dictation (Chrome on Android) |
| 7–11 | Offers, angles, hooks and critic, copy, tracking plan | Done, as the spec describes. **Prompts never yet run against Claude** |
| 12 | Pattern library | Tools and storage done; the pgvector column exists but no embeddings or retrieval by similarity yet |
| 13 | Package and publish guide | Done: web package with copy buttons, PDF download, guide |
| 14 | Ad account setup | Path A wizard and Path B form done; Facebook connect is a switched-off button |
| 15 | Back office | Done: clients, packages, AI cost per client and per package, failed runs, run-on-behalf |

## Not done, and placeholders to replace

- **No real model run yet.** All AI stages were tested with a stand-in model. Run the comparison on the test set next; expect to tune the prompts in `src/core/pipeline/prompts.ts`, which were written before Qwen was the everyday model.
- **Content is starter draft:** guidelines, policy rules (not Meta's policy text), business-type numbers, publish guide, and five seeded patterns.
- **Placeholders:** plan prices (₦15,000 and ₦35,000) and AI caps ($5 and $15) in `migrations/001_init.sql`; the "ads unlikely to pay" margin threshold (₦3,000).
- **Phone login is not built** (needs an SMS provider). Email login works once an email provider is set; see "Email" below.
- **Voice:** recordings are not stored or transcribed on the server; that needs a speech-to-text provider and file storage.
- **PDFs** are built on request, plain text layout, not kept in file storage.
- **Facebook connect, pattern embeddings, daily backups, error alerts, deployment:** not built.
# AI-ADS

## Email

Craft emails login codes and plan reminders (3 days before a plan ends, and once when it has ended; plans don't renew by themselves). Pick one provider in `.env`:

| Provider | Settings | Free tier |
| --- | --- | --- |
| Resend | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` | 3,000 emails a month, 100 a day |
| Brevo | `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY` | see brevo.com/pricing |
| Any SMTP server (e.g. Gmail, for testing) | `EMAIL_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Gmail: a Google app password; personal accounts send a limited number a day |

Check the setup with `npm run email-test -- you@example.com`.

Both need `EMAIL_FROM` (e.g. `Craft <hello@yourdomain.ng>`) on a domain you've verified with the provider (DNS records it gives you), or emails are refused or land in spam. `AIADS_PUBLIC_URL` is used for the "Pay for next month" link. In production with no provider the app refuses to sign anyone in, rather than printing codes to a log. Every email is recorded in `email_log`; "Delete my data" removes those records.

## Plans and renewals

Plans renew monthly through Paystack subscriptions. The first checkout of each plan creates its monthly Paystack plan automatically (stored in `plans.paystack_plan_code`); if you change a plan's price, clear that code so a new Paystack plan is made. Owners can cancel renewal, turn it back on, update their card and switch plans on the Plan page; a cancelled plan keeps working to the end of the paid month. "Delete my data" cancels the renewal with Paystack first and refuses to delete if that fails. Point Paystack's webhook at `/api/paystack/webhook`; it handles `charge.success`, `subscription.create`, `subscription.not_renew`, `subscription.disable` and `invoice.payment_failed`.
