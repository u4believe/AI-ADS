# Buying ads on open websites

Craft's open-web capability, built from the `craft-ads-mcp` design (`craftdoc.md`): an owner pastes a website and Craft
establishes whether ads can run there at all, whether its audience is real, which buying routes the site's own
`ads.txt` permits, what it will cost, and — once live — whether people, not bots, clicked. It also does an agency's
first work: media plan, creative brief, tracking plan. For direct bookings with a publisher, the money can be held in
escrow and released only against measured delivery.

The checks, scoring, routes, benchmarks, fraud signals and guardrail rules are the package's own (`src/core/openweb/`).
What changed is how they run: behind Craft's gate, in Postgres, and safe to put in front of users.

## How it differs from the standalone package

| | craft-ads-mcp | In Craft |
| --- | --- | --- |
| Where it runs | Its own stdio server, any caller | 16 tools on the `platform` server behind the gate: same roles, request ids, hourly cap and call log as everything else |
| Whose data | One global store keyed by domain or a caller-supplied advertiser id | Reports, human checks, audits and bookings belong to one business; another business never sees them |
| Storage | In memory, lost on restart | Postgres (`migrations/007_open_web.sql`); booking history cannot be edited |
| Fetching | Any URL, redirects followed blindly | Only public internet addresses on ports 80/443, checked at resolution, at every redirect and at connection (`net.ts`); size and time capped; robots.txt with Allow rules |
| Guardrail inputs | Quality score and "first booking" passed in by the caller | Taken from Craft's own records: the business's latest report (≤30 days) and its booking history. A publisher stops being "first" only after a booking with it was released in full |
| Releasing money | Any text of 10+ characters | Each stage needs measured figures: tag_live — your ad server's impressions and first day (≤48 h after start); mid-flight — a recorded audit for the booking at ≥40% of committed impressions, not stop_buying; final — 100% delivered, publisher over-reporting <1.25×, two live sightings. Plus the human checks (independent traffic, live analytics, CAC, ad tag accepted) must have passed in the latest report |
| Who moves money | Any caller | The owner commits a booking; only the back office (admin) marks it funded, releases or refunds. No AI agent can do any of these, or record a human check |
| Money | Not on any ledger | Every fund, release and refund is a balanced entry in Craft's double-entry ledger (`cash:escrow`, `liability:escrow_held`, `payable:publishers`, `payable:refunds`) |
| Platform routes | "Craft funds the advertiser's account" or "runs on Craft's account" | Not held at all: on Google, Meta, TikTok and YouTube the owner pays the platform from their own account, as everywhere in Craft. Escrow exists only for direct publisher bookings |
| Benchmarks | Fixed Meta range ₦500–₦5,000 per lead | Craft's own results for the business's type when reliable (e.g. ₦241–₦440 per lead for digital products), the general range otherwise |
| Creative brief | Template headlines | The owner's starred hooks from a Craft campaign lead the headline options |

Escrow is **off by default** (`AIADS_ESCROW_ENABLED`): holding client funds pending delivery is a regulated activity in
Nigeria. Settle the licensing position before switching it on. Craft records and enforces; collection and payout go
through a licensed provider, whose confirmed payment is what `payment_mark_funded` records.

## Tools

| Tool | Who | What |
| --- | --- | --- |
| `site_full_report` | owner, developer, admin | ads.txt, page, domain age, traffic; bucket, 0–100 score with factors, kill list, routes, open questions, checklist. Saved |
| `site_gate_check` | all readers | Fast bucket check for screening a list |
| `site_record_manual_checks` | owner, admin | What a person verified: claimed vs observed traffic, analytics access, CAC, ad tag, makegood, sightings |
| `site_resolve_seller` | all readers | Who is behind an ads.txt publisher id (sellers.json) |
| `buying_routes_catalog`, `benchmarks_get`, `open_web_capabilities` | all readers | Reference data and what this deployment can do |
| `media_plan_build`, `creative_brief_build`, `tracking_plan_build` | all readers | The agency work |
| `campaign_audit` | owner, developer, admin | The weekly three-number fraud audit; saved, and linked to a booking when given |
| `payment_intent_create` | owner | Commit a direct booking (blocked if a guardrail fails) |
| `payment_mark_funded`, `payment_release_milestone`, `payment_refund` | admin | Move held money |
| `payment_intent_get` | all readers | A booking with stages, balance and history |

"All readers" means the owner's screen, the developer role (you, over MCP) and the back office.

## Screens

The owner's **Websites** section follows the package's flow, one step per screen, with a step bar across the top:

| Step | Screen | What the owner does |
| --- | --- | --- |
| 1 | `/websites` | Paste a site; read the verdict, score, signs, routes, open questions and checklist; record what they found out (re-checks the site) |
| 2 | `/websites/plan` | Budget, goal, days → split by route, forecast ranges, verdict against Meta, sample-size check. Saved |
| 3 | `/websites/creative` | Offer, price, destination, tone, optionally a campaign's starred hooks → format, sizes, words (with copy buttons), wa.me link, design rules. Saved |
| 4 | `/websites/tracking` | Pick checked sites and sizes → a tagged link per site/size/week, the ad tag spec, GA4 events. Saved |
| 5 | `/websites/bookings` | Book a direct deal: only site-and-deal pairs the site's latest report (≤30 days) allows are offered; guardrails decide; the booking shows its stages, money and history |
| 6 | `/websites/audit` | Weekly numbers from the ad server, GA4 and the publisher → verdict and every fraud sign; saved against a booking when chosen |

Plans, briefs and tracking are stored in `open_web_work` (`migrations/010_open_web_work.sql`), per business.

**Back office → Website bookings** (`/admin/bookings`): mark a booking's money received (with the provider reference), release the next stage against its evidence (ad-server count and first day for stage 1; a weekly check for stages 2 and 3), or refund/cancel. Refusals name each check as the owner sees it on the checklist.

## Honest limits (unchanged from the package)

- No traffic figure is ever guessed. Without `SIMILARWEB_API_KEY` or `SEMRUSH_API_KEY` the traffic check is a human step.
- Domain age uses RDAP; `.ng` does not publish RDAP, so check the registry WHOIS by hand.
- Slot counts come from the server-rendered HTML, not a browser: lower bounds for sites that load ads with JavaScript.
- Never automatable: live GA4 access, installing the ad tag, signing an insertion order, sighting the placement from an
  unfamiliar device, publisher-side viewability.
- Figures are December 2026 vintage (`src/core/openweb/data.ts`); review quarterly. The dollar–naira rate is live (`src/core/fx.ts`): Open Exchange Rates (hourly; `OPEN_EXCHANGE_RATES_APP_ID`), with ExchangeRate-API's daily open feed as backup, fetched at most once an hour, plus `CRAFT_FX_MARGIN_PCT` (10%) so dollar costs err high; `CRAFT_USD_NGN_RATE` is only the last resort.
