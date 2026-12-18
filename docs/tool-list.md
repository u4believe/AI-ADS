# `platform` server — tool list

Generated from the code by `npm run docs`. Do not edit by hand.

No tool takes a client ID: the business is taken from the login. Every tool that changes data also takes a `request_id`; the same ID sent twice does the work once.

## Business tools

### `get_business_profile` — read-only

Returns the business record for the business you are working for: what they sell, price, cost, where customers buy, what makes them hesitate, and which interview questions are still unanswered. Call this first, before proposing offers or writing anything. Takes no inputs — the business is identified from the login.

No inputs.

Callers: owner_ui, developer, strategist, copywriter

### `save_interview_answer` — changes data

Saves one answer from the business interview, replacing any earlier answer to the same question. Use it only for something the owner actually said — never to store a guess. Money answers (price_ngn, cost_ngn, monthly_ad_budget_ngn) must be plain numbers in naira. converts_where takes every place customers buy, comma-separated (whatsapp, instagram_dm, facebook_messenger, tiktok, website, phone_call, walk_in, lead_form); ad_platforms every platform to advertise on (meta, tiktok, youtube).

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `question` | business_name \| business_type \| what_they_sell \| price_ngn \| cost_ngn \| converts_where \| how_customers_buy \| target_customer \| location \| objections \| proof \| ad_platforms \| monthly_ad_budget_ngn \| sizes_and_returns \| delivery_area_and_time \| what_customers_notice \| what_makes_different \| originality_and_warranty \| what_buyer_gets_and_result \| property_and_documents \| service_area_and_booking | yes | Which interview question this answers. |
| `answer` | string | yes | The owner's answer. For money questions, digits only, e.g. "15000". |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: owner_ui, developer, strategist

### `get_margin_check` — read-only

Returns the profit on one sale, the most the business can pay in ads to win one customer and still break even, a target that keeps half the margin, and a plain warning when ads are unlikely to pay. When enough real campaigns have been imported for this type of business, also returns what they actually paid per result (similar_businesses_paid). Use it before proposing offers, so no offer costs more per customer than the business earns. Needs price_ngn and cost_ngn answered first.

No inputs.

Callers: owner_ui, developer, strategist

## Campaign tools

### `start_campaign` — changes data

Creates a new campaign for the business and returns its campaign_id, which every later campaign tool needs. Call it once per campaign, after the business interview is answered — not to look up an existing campaign (use get_campaign for that).

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `goal` | string | no | What the owner wants from this campaign, in their words, e.g. "more WhatsApp orders for the new bags". |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: owner_ui, developer

### `get_campaign` — read-only

Returns the campaign's current stage, what must happen next, and everything produced so far: offers, angles, hooks with their Critic scores, ad text and tracking plan. Call it before every piece of work so you build on what is approved, and to check whether the owner has approved yet.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |

Callers: owner_ui, developer, strategist, copywriter, critic, compliance

### `save_offers` — changes data

Stores the three offer options for the owner to choose from, replacing any earlier unapproved set. Exactly three. Run get_margin_check first so no offer costs more than the business can afford. After this the campaign waits for the owner; once an offer is approved the offers can no longer be replaced.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `offers` | array | yes | Exactly three clearly different offers. |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: developer, strategist

### `approve_offer` — changes data

Records which offer the owner chose, with any edits they made to it. Only the owner's own click in the app can trigger this; it is never available to an agent.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `offer_id` | string | yes | The id of the chosen offer, from get_campaign. |
| `edits` | object | no | Changes the owner made to the offer before choosing it. |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: owner_ui

### `save_angles` — changes data

Stores the five angles for the approved offer, replacing any earlier unapproved set. Exactly five. Refused until the owner has approved an offer — check get_campaign first. After this the campaign waits for the owner to choose three.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `angles` | array | yes | Exactly five different ideas, not five wordings of one idea. |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: developer, strategist

### `approve_angles` — changes data

Records the three angles the owner chose. Only the owner's own click in the app can trigger this; it is never available to an agent.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `angle_ids` | array | yes | The ids of the three chosen angles. |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: owner_ui

### `save_hooks` — changes data

Stores a batch of hooks, each tagged with its angle, language style, hook type and platform. Adds to hooks already saved. Refused until the owner has approved angles, and every hook must belong to an approved angle. The server compares each hook to stored ads and other businesses' hooks: if any is a near-copy the whole batch is refused and you are told which ones to rewrite. Take tag names from the annotation guidelines.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `hooks` | array | yes |  |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: developer, copywriter

### `save_critic_scores` — changes data

Stores the Critic's scores for hooks in a campaign: one 0–10 score on each of cliché (10 = fresh), distinctness, language style and three-second fit, plus an overall score and a one-or-two-sentence reason the owner can read. Set discard to true for hooks too weak to show; the Copywriter then writes replacements. Re-scoring replaces earlier scores. The owner cannot star hooks until every live hook is scored.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `scores` | array | yes |  |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: developer, critic

### `record_selection` — changes data

Records that the owner starred (or un-starred) a hook. Use it only to record a choice the owner actually made — never to pick hooks for them. Refused until the Critic has scored the hook.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `hook_id` | string | yes |  |
| `selected` | boolean | yes | true to star the hook, false to remove the star. |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: owner_ui, developer

### `save_copy_and_briefs` — changes data

Stores the finished ad text, video scripts, shot lists and platform versions for the hooks the owner starred, replacing any earlier version. One item per starred hook per platform. Refused until the owner has starred at least one hook, and refused for any hook the owner did not star. Run check_ad_policy on the text before saving.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `ads` | array | yes |  |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: developer, copywriter

### `save_tracking_plan` — changes data

Stores the tracking plan: how the owner will know which ad produced which customer. Replaces any earlier plan. Refused until the ad text is saved. Match it to how customers actually buy (get_business_profile) — a WhatsApp seller needs a different plan from a website checkout.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `plan` | object | yes |  |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: developer, copywriter

### `get_campaign_package` — read-only

Returns the assembled package for a finished campaign: the approved offer and angles, the starred hooks, the ad text and briefs, and the tracking plan. Refused, with the current stage, if the campaign is not finished — use get_campaign to see work in progress.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |

Callers: owner_ui, developer

### `export_package_pdf` — changes data

Produces a PDF of the finished campaign package and returns a link to it. Refused if the campaign is not finished. Use it when the owner wants a file to keep or share; to read the package yourself, use get_campaign_package.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `campaign_id` | string | yes | The campaign_id returned by start_campaign. |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: owner_ui, developer

## Pattern tools

### `search_patterns` — read-only

Returns what the pattern library has learned for a business type and pipeline stage: the strongest patterns to follow (strongest first, with how many real ads that kept running for 30+ days showed each, and how many were stopped within a week), and separately the patterns to avoid — ones seen mostly in ads that did not last, with the weak spots seen in them. Use it before proposing offers or angles or writing hooks, then call get_pattern for the ones worth following. Patterns are structures to follow in original wording — never text to copy. Includes patterns filed under "general" that suit any business.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `business_type` | string | yes | The business_type from the business profile. |
| `stage` | offer \| angle \| hook \| copy | yes | What you are about to produce. |
| `language_style` | string | no | Only patterns in this language style, e.g. pidgin. |
| `limit` | integer | yes |  |

Callers: admin, developer, strategist, copywriter, critic

### `get_policy_lessons` — read-only

Returns the most common reasons real ads were removed by the ad platforms (from Google's Ads Transparency data), most common first. Use it when writing or scoring ads, to stay clear of what gets ads taken down. Empty until the reference data has been imported.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `limit` | integer | yes |  |

Callers: admin, developer, copywriter, critic

### `get_pattern` — read-only

Returns one pattern in full: its structure, a fill-in template, and why it works. Use it after search_patterns, for a pattern you intend to follow.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `pattern_id` | string | yes | An id from search_patterns. |

Callers: admin, developer, copywriter

### `check_similarity` — read-only

Compares a draft hook to stored outside ads and to other businesses' hooks, and says whether it is ok, similar, or a near-copy. Use it on a draft before save_hooks, which refuses near-copies. It returns a score and the kind of source only — never the matching text.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `text` | string | yes | The draft hook. |

Callers: developer, copywriter, critic

### `get_saturation` — read-only

Says how heavily a pattern is already used by businesses of one type on this platform, so you can avoid giving competing businesses the same ad. Use it before leaning on a pattern, and when scoring hooks. Returns counts only — never which businesses.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `pattern_id` | string | yes |  |
| `business_type` | string | yes | The business type to measure within. |

Callers: developer, copywriter, critic

### `add_pattern` — changes data

Adds a pattern to the library. Admin only; never available to an agent.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `name` | string | yes |  |
| `business_type` | string | yes | A business type, or "general" for patterns that suit any business. |
| `stage` | offer \| angle \| hook \| copy | yes |  |
| `language_style` | string | yes |  |
| `hook_type` | string | no |  |
| `offer_type` | string | no |  |
| `proof_type` | string | no |  |
| `last_seen` | string | no | The date an ad using this pattern was last seen running, YYYY-MM-DD. |
| `strength` | number | yes | How strong the evidence is, 0 to 1. |
| `summary` | string | yes |  |
| `template` | string | yes | The structure with blanks, in your own words — not a copied ad. |
| `why_it_works` | string | yes |  |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: admin

## Compliance and account tools

### `check_ad_policy` — read-only

Checks ad text for claims the platforms are likely to reject (guaranteed results, health cures, income promises, speaking to personal attributes, before-and-after, TikTok-only rules such as "swipe up"…) and gives the reason and a fix for each. Give the platform to apply its own rules too. Run it on hooks and ad text before they are saved. A clean result means no known rule matched — it is not a guarantee the platform will approve the ad.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `texts` | array | yes | The pieces of ad text to check. |
| `platform` | facebook \| instagram \| tiktok \| youtube | no | Apply this platform's own rules as well as the general ones. Without it, every rule is checked. |

Callers: developer, compliance

### `get_plan_and_usage` — read-only

Returns the business's plan, how much AI allowance is left, and how many calls it has made this hour. Use it when the owner asks about their plan or when a call was refused for usage.

No inputs.

Callers: owner_ui, developer

### `get_ad_account_setup` — read-only

Returns which ad-account setup path the owner is on and how far they have got, with the next step. Use it before telling the owner how to publish. Payment methods are added by the owner on Meta's own pages — the platform cannot do it.

No inputs.

Callers: owner_ui, developer

### `save_ad_account_id` — changes data

Stores the Meta ad account ID the owner pasted. Use it only with an ID the owner gave you — it looks like "act_1234567890" or just the digits. This does not connect to or change the ad account.

| Input | Type | Required | Meaning |
| --- | --- | --- | --- |
| `ad_account_id` | string | yes | e.g. act_1234567890 or 1234567890 |
| `request_id` | string | yes | A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action. |

Callers: owner_ui, developer

## Tools per caller

| Caller | Count | Tools |
| --- | --- | --- |
| owner_ui | 26 | get_business_profile, save_interview_answer, get_margin_check, start_campaign, get_campaign, approve_offer, approve_angles, record_selection, get_campaign_package, export_package_pdf, get_plan_and_usage, get_ad_account_setup, save_ad_account_id, site_gate_check, site_resolve_seller, buying_routes_catalog, media_plan_build, creative_brief_build, tracking_plan_build, benchmarks_get, open_web_capabilities, payment_intent_get, site_full_report, site_record_manual_checks, campaign_audit, payment_intent_create |
| admin | 19 | add_pattern, search_patterns, get_pattern, get_policy_lessons, site_gate_check, site_resolve_seller, buying_routes_catalog, media_plan_build, creative_brief_build, tracking_plan_build, benchmarks_get, open_web_capabilities, payment_intent_get, site_full_report, site_record_manual_checks, campaign_audit, payment_mark_funded, payment_release_milestone, payment_refund |
| developer | 34 | get_business_profile, save_interview_answer, get_margin_check, start_campaign, get_campaign, save_offers, save_angles, save_hooks, save_critic_scores, record_selection, save_copy_and_briefs, save_tracking_plan, get_campaign_package, export_package_pdf, search_patterns, get_pattern, check_similarity, get_saturation, get_policy_lessons, check_ad_policy, get_plan_and_usage, get_ad_account_setup, save_ad_account_id, site_gate_check, site_resolve_seller, buying_routes_catalog, media_plan_build, creative_brief_build, tracking_plan_build, benchmarks_get, open_web_capabilities, payment_intent_get, site_full_report, campaign_audit |
| strategist | 7 | get_business_profile, save_interview_answer, get_margin_check, search_patterns, get_campaign, save_offers, save_angles |
| copywriter | 10 | get_business_profile, get_campaign, search_patterns, get_pattern, check_similarity, get_saturation, get_policy_lessons, save_hooks, save_copy_and_briefs, save_tracking_plan |
| critic | 6 | get_campaign, check_similarity, get_saturation, search_patterns, get_policy_lessons, save_critic_scores |
| compliance | 2 | get_campaign, check_ad_policy |
