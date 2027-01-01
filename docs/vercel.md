# The website on Vercel, everything else on Railway

The website is the whole Next.js app at the repository root: its pages and the server code behind them. Vercel runs
both, so it needs the database and secrets too. The worker, billing, media, connections, mobile API and Redis stay on
Railway ([railway.md](railway.md)).

## 1. Railway

1. Give `billing`, `media` and `connections` a **public address** each (Settings → Networking). Vercel cannot reach
   Railway's private ones. They refuse every call not signed with `CRAFT_SERVICE_SECRET`, so that secret must be long and
   random; only `/health` answers without it.
2. On `mobile`, set `CORE_URL` to the website's address (`https://yourdomain`).
3. On `worker`, `connections` and wherever else it is set, `AIADS_PUBLIC_URL` is the website's address.
4. Once Vercel works, stop Railway's `web` service.

## 2. Vercel

Import the repository. Root Directory `./`, framework Next.js, Node.js 24, production branch `main`. Under Functions, pick
the region nearest the Supabase projects: every page makes several database calls.

Environment variables (Production):

```
CRAFT_ENV=production
CRAFT_SERVICE_SECRET=<the same as on Railway>
DATABASE_URL, LEARNING_DATABASE_URL        (session pooler addresses)
AIADS_DB_POOL=2
SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
BILLING_URL, MEDIA_URL, CONNECTIONS_URL     (https://, the public addresses)
MOBILE_API_URL                              (https://, the mobile service)
AIADS_PUBLIC_URL=https://yourdomain
EMAIL_PROVIDER, EMAIL_FROM and the provider's key
SENTRY_DSN                                  (if used)
```

Do not give these to Preview deployments: a preview with them would work on live data and apply unfinished database
changes. Settings that only the worker or one service uses (AI keys, Paystack, `AIADS_TOKEN_KEY`) are not needed here.

Redis stays private on Railway. Leave `REDIS_URL` off Vercel: the website saves its events in the database, and the worker
passes them on. The service levels page then cannot see events that failed for good, so check those in Redis on Railway.

## 3. Limits to know

- One request can carry 4.5 MB. The studio shrinks large photos and sends them one by one. In the back office, the results
  file and ad screenshot must stay under about 4 MB.
- Each running copy opens up to 2 connections to each database. Watch the count in Supabase as traffic grows; the pool
  is 40 for everything together.
- Paystack's webhook and the Meta, TikTok and Google redirect addresses use the website's domain.
