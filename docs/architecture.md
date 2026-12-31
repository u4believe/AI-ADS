# Craft's architecture (stage 2, cheap version)

Craft is five services built from this one repository:

| Service | What it owns | Its data | Start |
| --- | --- | --- | --- |
| **core** | Web app, mobile API (`/api/v1`), MCP tools, interview, campaigns, publishing, website ads, connections, notifications | Postgres schema `public` | `npm start` (web) and `npm run worker` |
| **billing** | Plans, Paystack, the double-entry ledger, AI allowances, plan reminders | Postgres schema `billing` | `npm run billing` |
| **media** | Creative studio (reference uploads, pictures, videos, preference learning) and website banners | Postgres schema `media`, files in Supabase Storage or the database | `npm run media` |
| **connections** | Owners' Meta, TikTok and Google Ads connections: sign-in, the chosen account, daily results, and the encrypted tokens | Postgres schema `connections` | `npm run connections` |
| **mobile API** | The app's backend (`/api/v1`): signs the app in and shapes core's answers for it; owned with the mobile team | none: it keeps no data | `npm run mobile-api` |

Core also keeps a **learning store**, apart from everything above: the ads Craft learns from, their real results, the
patterns found in them, and the permission for each (Postgres schema `learning`, pictures in the private
`craft-learning` bucket). See "What Craft learns from" below.

All of them share one Postgres server (Supabase). Each service has its own schema and, in production, its own database
login that can only reach that schema (`scripts/service-roles.sql`). No service reads another's tables: it calls the
other service's contract, or reacts to its events.

## How the services talk

- **Contracts** (`src/services/*/api.ts`). Core uses `billing()`, `media()` and `connections()` from
  `src/core/services.ts`. With `BILLING_URL` / `MEDIA_URL` / `CONNECTIONS_URL` set they are HTTP clients; without them the same contract
  runs inside the calling process against the service's own schema. So a developer's machine, the tests and a small
  deployment run everything in one web process and one worker, while production can run the services apart, with no
  code change.
- **Signed calls** (`src/platform/internal.ts`). Every call between services carries an HMAC signature over the caller,
  time, method, path and body (`CRAFT_SERVICE_SECRET`), and is refused if it is wrong or older than five minutes.
- **Events** (`src/platform/events.ts`). A service records an event in its own `outbox` table in the same transaction as
  the change it reports; a relay sends outbox rows to Redis Streams (`REDIS_URL`); each service reads the stream
  through its own consumer group and records each handled event in its `inbox`, so a repeated delivery has its effect
  once. Failed handlers are retried, and after 8 tries the event goes to the `craft:events:dead` stream.

| Event | From | Handled by | Does |
| --- | --- | --- | --- |
| `ledger.post` | core, media | billing | Posts an AI cost or escrow movement to the ledger, once per reference |
| `business.deleted` | core | billing, media | Removes the plan / the files and pictures; the ledger and payments stay |
| `plan.ending_soon`, `plan.ended` | billing | core | Emails the owner, once per plan period |
| `plan.activated` | billing | — | For future use (e.g. a welcome message) |
| `media.ready`, `media.failed` | media | — | For future use (e.g. a push when pictures are ready) |
| `connection.account_chosen`, `connection.removed` | connections | core | Fills in, or clears, the Meta ad-account page |

## Money stays exact

- An AI request's log row and its `ledger.post` event are written in one transaction, so a cost is never lost or
  charged twice; billing posts it under the request's reference, and the ledger refuses a repeat.
- The allowance check is a call to billing before each AI or media request. Costs reach the ledger a moment after the
  request, so a business can overshoot its allowance by about one request.
- The Paystack webhook still arrives at core (`/api/paystack/webhook`, unchanged for Paystack) and is handed to billing
  as it arrived; billing checks Paystack's signature itself.

## What Craft learns from

- **Its own schema and connection** (`learning()` in `src/core/services.ts`), which cannot see any other schema. It can
  be on a database of its own with `LEARNING_DATABASE_URL`; `scripts/move-service-db.sh learning` moves it. Owners' files
  stay in media's bucket and are never copied here; the two buckets must have different names.
- **Permission for each ad** (`src/core/library/permission.ts`): `pending`, `patterns`, `training` or `refused`, with who
  agreed, how and when. Only `patterns` and `training` ads are broken down by the AI. Ads anyone can see in a public ad
  library start at `patterns`; ads from a connected account start at the account's answer, which is `pending` until
  someone records it (Back office, Ad results). One ad can be given its own answer in the Ad library.
- **Withdrawing permission** removes the ad's evidence, and any learned pattern no other ad supports. A refused
  account's results also leave the benchmarks. The stored ad and the log of past AI requests are not deleted.
- **The AI models do not keep it.** They see a few patterns inside one request. OpenRouter requests, for text, pictures
  and videos, are limited to providers that do not collect data (`data_collection: deny`); a provider may still hold a
  request for a limited time under its own terms.
- **A model of Craft's own** may be trained only on ads whose permission is `training`, never on text another AI wrote
  without checking that AI's terms.

- **Clients' details are kept out** (`src/core/library/client-details.ts`). For ads from connected accounts, the AI and
  Craft's own models see only cleaned words: links, emails, phones and handles are removed by shape, names from the
  `client_details` list (in the database, never in code). A person must check each new or changed wording once (Back
  office, Craft AI, or `npm run craft-ai -- words`); until then the ad is not learned from. `training_examples` holds the
  cleaned words only, without the account, price, cost or profit. The original ad stays in the learning store.

- **The AI study of ads is off until a number is set**: `AIADS_ADS_STUDIED_PER_DAY` (0 when empty) is how many ads the
  worker may break down each day, because each one costs AI money. By hand: `npm run library -- analyze --limit 10`.

### Craft's own AI, learning in parallel (`src/core/craftai/`)

It calls no AI provider and costs nothing to run. See it at Back office, Craft AI, or `npm run craft-ai -- status`.
- **Training record.** Ads: the view `training_examples` holds only ads cleared for training, and says whose words they
  are (`meta_ad_accounts.text_origin`, set with `npm run craft-ai -- written-by`); a writing model may use only `human`
  ones. Owners: `campaign_choices` (core) keeps what was offered, chosen and edited, and which model wrote it. It is
  deleted with the account, and `may_train` stays false until owners can consent.
- **Expert answers** (`expert.ts`). The ads creator's answers are exported from his private page and brought in with
  `npm run craft-ai -- import-answers <file> --told <questions.json>`. `USED_FOR` says which campaign step sees each one;
  anything not listed is for the team only. Permission answers are printed, never applied.
- **The judge** (`judge.ts`), silent. Daily, in the worker: it guesses on ads it has not learned from, checks earlier
  guesses, then learns again if the evidence changed. It starts at 30 judged ads cleared for training (8 of each kind).
  One wording in five is a test it never learns from. It is measured against a plain guess (always the commoner result),
  and on owners' campaigns its opinion is stored beside the Critic's score (`judge_shadow`). Nothing acts on it.
  Withdrawing training permission deletes every version that learned from the ad.

## Moving a service to a database of its own

Each service can run on its own database (for example its own Supabase project, in the same organization):
- **Fresh databases build themselves.** `migrations/<service>/000_tables.sql` creates every table the service needs
  (billing also its plans, ledger guards and internal account), only where missing, so it changes nothing on the
  shared server.
- **The service knows where it is.** On core's server (same host, port and database, whatever login) it waits for
  core's migrations to move its tables, then migrates; on a database of its own it migrates straight away.
- **Moving existing data**, one service at a time, in a quiet hour:
  1. Back up. Create the new project. Stop that service (in one-process mode, the web app and worker).
  2. `SOURCE_URL=<shared> TARGET_URL=<new> scripts/move-service-db.sh billing` copies the schema and compares every
     table's row count (and, for billing, that the ledger balances). It refuses a target that already has the tables.
  3. Set `BILLING_DATABASE_URL` (or `MEDIA_…`, `CONNECTIONS_…`, `LEARNING_…`) to the new address on Railway, and start the service.
  4. Check /admin/sli. Keep the old schema on the shared server for a week, then drop it.
- **Suggested order:** connections (security), billing (money), then media. Core stays on the original project.

## Keeping the big tables and files in check

- **Media files live in Supabase Storage** once `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set: a private
  bucket (`MEDIA_BUCKET`) is created on start, and `npm run media:move-files` moves files still in the database there.
- **The AI request logs and connected accounts' daily results are split by month** (Postgres partitions). Each day the
  owning service adds the next months and drops whole months past their retention (`AIADS_AI_LOG_MONTHS`, default
  13; `AIADS_RESULTS_MONTHS`, default 25). Costs stay in billing's ledger for good; only the detailed log goes.
- **The allowance check is cached for 5 seconds** when billing runs apart (`BILLING_USAGE_CACHE_SECONDS`), so most AI
  calls need no call to billing; a business can go over its allowance by the calls of those few seconds.
- **The app checks a running campaign every 20 seconds** instead of every 4, and reloads the moment the "ready" push
  notification arrives (every 8 seconds when push is not set up).

## Tokens stay with the connections service

Ad-account tokens are only ever decrypted by the connections service (`AIADS_TOKEN_KEY` lives there alone once it runs
apart). When core publishes, or reads a Meta account's ads for interview suggestions, it asks for a fresh token by a
signed call; the service renews Google's first if needed and records each hand-out (`token_handouts`: which service,
for what, with the request id). Listing a business's connections never includes a token.

## The mobile API

The app talks only to `/api/v1`. The mobile service answers it (`src/services/mobile`); with `CORE_URL` it calls core's
operations (`src/core/ownerops.ts`) over the signed `POST /api/internal/ops`, and each operation resolves the owner from
the app's own access token in core, so the mobile service cannot act for a business without its owner's token. Without
`CORE_URL`, and in the web app's own `/api/v1`, the same router runs with core in the same process. The contract is
written in `src/services/mobile/contract.ts`; `npm run api:spec` writes `docs/api/openapi.json`. See docs/teams.md.

## Monitoring

- **Request ids** follow each request through every service (`x-request-id`); logs are one JSON line each, with the
  service and request id, so Railway's log search can follow one request.
- **Errors** anywhere (web pages, actions, routes, services, jobs) are logged and, with `SENTRY_DSN`, sent to Sentry.
- **Request counts** per minute (total, server errors, answers slower than 1.5 s) go to each service's `http_stats`.
- **Heartbeats**: every process records it is alive (`heartbeats`). `GET /api/health` on the web app answers 503 when
  the database is unreachable or the worker has not checked in for 2 minutes; each service has `GET /health`. Point an
  uptime monitor (UptimeRobot or Better Stack, free) at them every minute.
- **SLIs against SLOs** (`src/platform/slo.ts`, `src/core/sli.ts` and each service's `slis()`), measured from each
  service's own records and shown together at **/admin/sli**: availability, speed, login emails, campaign steps
  (success and the 95th-percentile time), publishing, push, payments activating within 5 minutes, the ledger balancing,
  pictures and videos on time, fresh connected results, event lag, dead letters and worker heartbeats. Too few events
  (under 20) are shown but not judged.
- **Usage, per app** (`src/core/activity.ts`, shown at **/admin/usage**): the web app (a page-view beacon) and the
  mobile app (every call is tagged `X-Craft-Client: android/<version>`, plus the screen the owner opens) are measured
  apart: active owners per day, week and month, who came back, the pages and screens opened most, the busiest API calls,
  speed, errors, app versions in use, and the businesses that use Craft most. `/admin/sli` also has availability and
  speed SLIs for each app. Saved as hourly and daily totals, so it adds almost no load. Privacy: Craft's own ids only,
  no IP addresses, devices or anything owners type; daily rows kept 13 months then rolled into monthly totals; erased by
  "Delete my data"; admins only. Say this in the privacy policy (see below).
- **Alerts**: every 5 minutes the worker checks the SLOs and emails the admins (or `ALERT_EMAIL`) about each one missed,
  at most once an hour per SLI.

## For the privacy policy

Suggested wording, to have checked by a Nigerian data protection lawyer: "To keep Craft reliable and improve it, we
record which pages and app screens you open, when, and which version of the app you use, linked to your Craft account.
We do not record your IP address, device details or what you type for this. We keep the daily records for 13 months,
then only monthly totals; we never sell them or share them for advertising; deleting your account deletes them. They are
stored with our database provider in <region>."

## Deploying on Railway

1. Keep the web app and worker as they are (`deploy/railway.web.json`, `deploy/railway.worker.json`).
2. Add a Redis service, and services from this repo: billing, media, connections and the mobile API
   (`deploy/railway.<name>.json`). Each listens on Railway's `PORT`. Only the web app and the mobile API are public.
3. Set on every service: `CRAFT_SERVICE_SECRET` (the same long random value), `REDIS_URL`, `DATABASE_URL`.
   On the web app and worker: `BILLING_URL=http://<billing private domain>:<port>`, `MEDIA_URL=…`, `CONNECTIONS_URL=…`.
   On the mobile API: `CORE_URL=http://<web app private domain>:<port>`. On the web app: `MOBILE_API_URL=<the mobile
   API's public address>`, which turns off the web app's own copy of `/api/v1` so app traffic only takes one way. On connections: `AIADS_TOKEN_KEY` and the
   platforms' app ids and secrets (and remove `AIADS_TOKEN_KEY` from the other services).
   On media: `OPENROUTER_API_KEY`, and `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` to keep files in Storage.
4. Start the web app or worker once on the new version: it moves billing's and media's tables into their schemas.
   Billing and media wait until that has happened.
5. Run `scripts/service-roles.sql` and switch billing, media and connections to their own logins
   (`BILLING_DATABASE_URL`, `MEDIA_DATABASE_URL`, `CONNECTIONS_DATABASE_URL`).

Leaving `BILLING_URL`, `MEDIA_URL`, `CONNECTIONS_URL` and `REDIS_URL` unset keeps the one-process setup: the worker
runs billing's, media's and connections' background work and events itself.

## When to go further

Kafka, a separate document store, ClickHouse and regional cells wait until the numbers need them: the database stays
above about 60% busy, the queues back up, or a second engineer joins.
