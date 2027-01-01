# Running the five services on Railway

Core is two programs (the web app and the worker), so five services are **six Railway services plus Redis**, all from
this repository.

| Railway service | Config file | `PORT` | Public address |
| --- | --- | --- | --- |
| `web` (core) | `/deploy/railway.web.json` | 3000 | Yes: Craft's website |
| `worker` (core) | `/deploy/railway.worker.json` | none | No |
| `billing` | `/deploy/railway.billing.json` | 4100 | **No** |
| `media` | `/deploy/railway.media.json` | 4200 | **No** |
| `connections` | `/deploy/railway.connections.json` | 4400 | **No** |
| `mobile` | `/deploy/railway.mobile.json` | 4300 | Yes: the Android app |

The names matter: the addresses below use them. If the website runs on Vercel instead of `web`, follow
[vercel.md](vercel.md) too: it changes which services need a public address.

## 1. Before you start

- Back up the core database.
- In the core Supabase project, open the database settings and raise the connection pooler's **pool size to 40**. The
  usual 15 (check yours) is only just enough for five programs, and a deploy briefly runs two copies of each.
- Make two secrets with `openssl rand -hex 32`: one for `CRAFT_SERVICE_SECRET`, one for `AIADS_TOKEN_KEY`. If
  `AIADS_TOKEN_KEY` is already in use, **keep the old value**: a new one makes connected ad accounts unreadable.

## 2. Create them

1. Add **Redis** (New → Database → Redis).
2. Add the four new services from this GitHub repository and name them as above. Railway stopped reading config files
   (`/deploy/railway.*.json`) for new services, so enter these in each one's Settings, from its file: **Custom Start
   Command** (`startCommand`), **Healthcheck Path** (`healthcheckPath`) and **Restart Policy** (On Failure, 10 retries).
   Add `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` to its variables with the `drainingSeconds` value. Every service except
   `web` needs no build: set its **Custom Build Command** to `echo "nothing to build"`.
3. Add the settings below. Leave the public address off for billing, media and connections.

## 3. Settings

**Shared by all six** (Project Settings → Shared Variables, then share them with each service):

```
NODE_ENV=production
CRAFT_ENV=production
CRAFT_SERVICE_SECRET=<the first secret>
SENTRY_DSN=<if you use Sentry>
```

**web, worker, billing, media and connections** (not mobile, which has no database):

```
DATABASE_URL=<core's session pooler address>
AIADS_DB_POOL=3
REDIS_URL=${{Redis.REDIS_URL}}
```

**web and worker:**

```
BILLING_URL=http://${{billing.RAILWAY_PRIVATE_DOMAIN}}:4100
MEDIA_URL=http://${{media.RAILWAY_PRIVATE_DOMAIN}}:4200
CONNECTIONS_URL=http://${{connections.RAILWAY_PRIVATE_DOMAIN}}:4400
LEARNING_DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
AIADS_PUBLIC_URL, the EMAIL_ settings and the email provider's key
```

**Only on one of them:**

| Service | Also needs |
| --- | --- |
| `web` | `PORT=3000`, `MOBILE_API_URL=https://<mobile's public address>` (set this last) |
| `worker` | `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `META_MARKETING_TOKEN`, `ALERT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_JSON` |
| `billing` | `PORT=4100`, `PAYSTACK_SECRET_KEY`, `AIADS_PLANS`, `AIADS_TEST_AI_CAP_USD` |
| `media` | `PORT=4200`, `OPENROUTER_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| `connections` | `PORT=4400`, `AIADS_TOKEN_KEY`, `AIADS_PUBLIC_URL`, and the `META_APP_`, `META_LOGIN_CONFIG_ID`, `TIKTOK_ADS_` and `GOOGLE_ADS_` settings |
| `mobile` | `PORT=4300`, `CORE_URL=http://${{web.RAILWAY_PRIVATE_DOMAIN}}:3000` |

Any other setting in use today (exchange rate, website ads, Meta version) stays on web and worker. A `META_GRAPH_VERSION`
goes on connections too. Paystack's webhook and the ad platforms' redirect addresses still point at the website.

## 4. Switch over, in this order

1. Deploy `billing`, `media` and `connections`. They use the tables already there and do nothing to the website yet.
   Each must show as healthy.
2. Add the three `_URL` settings and `REDIS_URL` to `web` and `worker` **together**, and deploy both. The worker's log
   should say `billing is the service at …` and `events through Redis`.
3. Deploy `mobile`, open `https://<its address>/health`, then set `MOBILE_API_URL` on `web`.
4. Point the Android app at the mobile service's address (`-Pcraft.apiBase=`), and at the website (`-Pcraft.webBase=`), and rebuild it. An app built for the
   website's address stops working once step 3 is done.
5. Remove `PAYSTACK_SECRET_KEY` and `AIADS_TOKEN_KEY` from web and worker.

**To go back:** put `PAYSTACK_SECRET_KEY` and `AIADS_TOKEN_KEY` back on web and worker, remove the three `_URL`
settings, `REDIS_URL` and `MOBILE_API_URL`, and redeploy both. Then stop the other services. The data is the same
either way.

## 5. Check it

- `/admin/sli` lists core, billing, media and connections. One that cannot be reached shows as "Service answers: 0%".
- `https://<website>/api/health` and `https://<mobile>/health` answer `ok: true`. Point the uptime monitor at both.
- Run one campaign, open the plan page, and make one picture.

## When a service is down

| Down | What owners see |
| --- | --- |
| billing | Screens that show the plan, such as the app's home screen, do not load. Campaign steps wait and retry after 30 seconds, then a minute |
| media | No new pictures or videos. Everything else works |
| connections | No connecting accounts, results or publishing. Everything else works |
| mobile | The Android app stops. The website works |
| web | The website and the app stop |
| worker | Pages open, but campaign steps wait until it is back |

## Scaling one

Add replicas to the busy service only. All six can run several copies: they share out jobs and events. Before adding
any, count connections: copies × 3, doubled for a deploy, must stay under the pool size. The mobile API's sign-in limit
is counted per copy.

Do not run `npm run services -- --live-database` on a computer while Railway is running: that copy would take events
that Railway's services are waiting for.
