# AI Ads Platform — MCP Design

Nov 15, 2026 · @Believe

The application exposes its abilities as tools on three Model Context Protocol servers. The Campaign Brain's agents use them inside the app, you use them from Claude while building and testing, and later an owner's own AI assistant can use a restricted set.

## 1. What MCP does here

MCP is the common socket through which an AI model discovers and calls your application's abilities. You describe each ability once as a tool, and any MCP-capable model or app can use it without a custom integration.

### Three uses, in order of when they matter

| Use | Who is calling | When |
| --- | --- | --- |
| The Campaign Brain's agents call tools to read a business profile, fetch patterns, save hooks | Your own app | MVP |
| You run and test the pipeline from Claude on your laptop, without building screens first | You | MVP, and useful from the first week |
| An owner's own AI assistant asks your platform for hooks or results | Outside AI apps | After launch |

### What MCP is not

- **It is not the application.** The database, billing, screens and pipeline exist with or without it. MCP is the doorway to them.
- **It is not required between your own services.** Inside the app, agents can call the same tool functions directly. The value of defining them as MCP tools is that the same definitions serve you in Claude today and outside assistants later.
- **It does not make anything safe by itself.** Every rule in section 6 has to be enforced by your servers.

### The parts of MCP this design uses

| Part | What it is | Used for |
| --- | --- | --- |
| Tools | Actions a model can call, each with a name, a description and a fixed input format | Almost everything |
| Resources | Read-only material an app can load as context | Annotation guidelines, policy rules, a finished campaign package |
| Prompts | Ready-made task templates a person can pick | "Start a campaign", "Review these hooks" |
| Local transport (stdio) | The server runs on your own machine | You, testing from Claude on your laptop |
| Remote transport (Streamable HTTP) | The server runs on the internet | The live app, and outside assistants |
| Authorization (OAuth 2.1) | How a remote server knows who is calling | Required for anything outside your own machine |

This design follows the 2026-07-28 revision of the specification, the current one as of this document. In that revision servers hold no session between calls, so anything that spans several calls is carried by an explicit ID the model passes back. Here that ID is the `campaign_id`. See the [specification release notes](https://blog.modelcontextprotocol.io/posts/2026-07-28/) and [an overview of the protocol](https://scalar.com/learn/mcp/what-is-mcp).

## 2. At a glance

&#91;embedded content: MCP layout · 3 callers, 1 gate, 3 servers\]

The rows are not one-to-one. The Campaign Brain's agents use all three servers, you use all three while testing, and an owner's assistant reaches only a restricted set of `platform` and `meta-ads` tools.

Three servers rather than one, because they carry different risks. `platform` touches only your own data. `research` brings in outside content that must be treated as untrusted. `meta-ads` touches a client's real ad account and stays switched off until Meta approves the permissions.

## 3. The `platform` server

The core server, built for the MVP. It reads and writes only your own database. "Changes data" means the tool saves something; everything else only reads.

No tool takes a client ID as an input. The server works out which client is calling from the login, so one client can never ask for another's data.

### Business tools

| Tool | What it does | Changes data |
| --- | --- | --- |
| `get_business_profile` | Returns the business record: what they sell, price, cost, how customers buy | No |
| `save_interview_answer` | Saves one answer from the business interview | Yes |
| `get_margin_check` | Returns margin and the most the business can afford to pay per customer | No |

### Campaign tools

Each campaign has a `campaign_id`. `start_campaign` creates it, and every later tool takes it as an input.

| Tool | What it does | Changes data |
| --- | --- | --- |
| `start_campaign` | Creates a campaign for the business and returns its `campaign_id` | Yes |
| `get_campaign` | Returns the campaign's current stage and everything produced so far | No |
| `save_offers` | Stores the three offer options the Strategist produced | Yes |
| `approve_offer` | Records which offer the owner chose. **Only the owner's click can trigger this** | Yes |
| `save_angles` | Stores the five angles | Yes |
| `approve_angles` | Records the three angles the owner chose. **Owner only** | Yes |
| `save_hooks` | Stores hooks with their tags: angle, language style, hook type, platform | Yes |
| `save_critic_scores` | Stores the Critic's score and reason for each hook | Yes |
| `record_selection` | Records a hook the owner starred | Yes |
| `save_copy_and_briefs` | Stores ad text, scripts, shot lists and platform versions | Yes |
| `save_tracking_plan` | Stores the tracking plan | Yes |
| `get_campaign_package` | Returns the assembled package | No |
| `export_package_pdf` | Produces the PDF and returns a link to it | Yes |

A stage tool refuses to run if the stage before it is not approved. Hooks cannot be saved for a campaign with no approved angles.

### Pattern tools

| Tool | What it does | Changes data |
| --- | --- | --- |
| `search_patterns` | Returns the strongest patterns for a business type, stage and language style | No |
| `get_pattern` | Returns one pattern in full | No |
| `check_similarity` | Compares a draft hook to stored ads and other clients' hooks, and flags near-copies | No |
| `get_saturation` | Says how heavily a pattern is already used by your clients in that business type | No |
| `add_pattern` | Adds a pattern to the library. **Admin only** | Yes |

### Compliance and account tools

| Tool | What it does | Changes data |
| --- | --- | --- |
| `check_ad_policy` | Flags claims Meta is likely to reject, with the reason | No |
| `get_plan_and_usage` | Returns the client's plan and how much AI allowance is left | No |
| `get_ad_account_setup` | Returns which setup path the owner is on and how far they have got | No |
| `save_ad_account_id` | Stores the ad account ID the owner pasted | Yes |

### Which agent may use which tools

| Agent | Tools |
| --- | --- |
| Strategist | Business tools, `search_patterns`, `save_offers`, `save_angles` |
| Copywriter | `get_campaign`, pattern tools, `save_hooks`, `save_copy_and_briefs` |
| Critic | `get_campaign`, `check_similarity`, `get_saturation`, `save_critic_scores` |
| Compliance | `get_campaign`, `check_ad_policy` |
| Any agent | Never `approve_offer`, `approve_angles`, `add_pattern` |

## 4. The `research` and `meta-ads` servers

### `research`: outside ads and websites

Used by the Researcher agent during grounding, and by your ingestion jobs. Everything it returns was written by strangers, so every result is labelled as outside content and treated as data, never as instructions.

| Tool | What it does | Available |
| --- | --- | --- |
| `search_ad_library` | Finds ads running in Nigeria by keyword or advertiser page, with how long each has been running | Once your Meta developer account is verified for the Ad Library API. Until then, the hand-built swipe file stands in |
| `get_ad_details` | Returns one ad's text, format, start date and platforms | Same |
| `fetch_business_page` | Reads the owner's own website or public Instagram page and returns the text | MVP |
| `audit_landing_page` | Loads a page and reports speed, mobile layout, form length and whether the message matches the ad | MVP |
| `search_trending_creative` | Returns top-performing ads and trends from TikTok Creative Center by region and business type | After MVP |

Only the Researcher agent may call this server. The Copywriter never sees raw outside ads, only the patterns distilled from them, which keeps copied wording out of your output.

### `meta-ads`: the client's own ad account

Switched off at launch. Each group of tools turns on when Meta approves the matching permission. Every tool checks, before it runs, that this client has connected this account and granted that permission.

| Tool | What it does | Needs | Changes the ad account |
| --- | --- | --- | --- |
| `list_ad_accounts` | Lists the ad accounts the owner connected | `ads_read` | No |
| `get_account_health` | Returns account status, any disable reason, and payment method state | `ads_read` | No |
| `get_campaign_results` | Returns spend, reach, clicks, messages and conversions per campaign | `ads_read` | No |
| `get_ad_results` | Returns results per ad, including video drop-off | `ads_read` | No |
| `get_pixel_status` | Says whether tracking events are arriving | `ads_read` | No |
| `create_campaign_draft` | Builds a campaign in the account, paused | `ads_management` | Yes |
| `launch_campaign` | Turns a paused campaign on. **Owner approval every time** | `ads_management` | Yes, spends money |
| `pause_ad` | Pauses an ad | `ads_management` | Yes |
| `update_budget` | Changes a budget. **Owner approval for any increase** | `ads_management` | Yes, spends money |
| `create_ad_account` | Creates an ad account in the owner's Business portfolio | `business_management` | Yes |

There is no tool for adding a payment method, because Meta does not allow an app to do that. The owner adds it on Meta's own pages.

TikTok and Google get their own servers later, with the same shape: read tools first, write tools behind approval.

## 5. Resources and prompts

### Resources: read-only material

| Resource | What it holds | Who reads it |
| --- | --- | --- |
| Annotation guidelines | The written definitions of each hook type, angle type, proof type and language style | Copywriter, Critic, your annotators |
| Policy rules | The list of claims and wording Meta rejects, with examples | Compliance, Copywriter |
| Business type profiles | For each business type served: typical prices, typical cost per customer, how customers usually buy | Strategist |
| Campaign package | A finished package, by `campaign_id` | The owner's assistant, the PDF builder |
| Publish guide | The step-by-step guide to pasting a package into Ads Manager | The owner's assistant |

The guidelines and policy rules live here, in one place, and not inside each agent's instructions. When the ad creator's interview changes a definition, you change it once.

### Prompts: ready-made tasks

| Prompt | What it starts | For |
| --- | --- | --- |
| Start a campaign | The full pipeline for a business, stopping at each approval | You, when testing from Claude |
| Review these hooks | The Critic's scoring on a set of hooks | You, and the ad creator when annotating |
| Explain my results | A plain-language reading of a campaign's results | Owners, once `ads_read` is on |
| What should I test next | A suggested next test with the budget to read it | Owners, once `ads_read` is on |

## 6. Safety rules

These are enforced by the servers. A rule that exists only in an agent's instructions is not a rule, because a model can be talked out of its instructions.

| Rule | How it is enforced |
| --- | --- |
| **One client can never reach another's data** | The client is taken from the login, never from a tool input. Every database query is filtered by it |
| **Agents cannot approve on the owner's behalf** | Approval tools accept calls only from the owner's logged-in screen, not from any agent |
| **Nothing that spends money runs without the owner** | `launch_campaign` and budget increases create a request. The owner confirms it in the app. Only then does the server act |
| **Outside content is data, not instructions** | Everything from `research` is wrapped and labelled as outside content. Only the Researcher sees it, and the Researcher has no tools that change anything |
| **Each agent gets only the tools it needs** | The gate holds a list of allowed tools per caller, as in section 3. Anything not on the list is refused |
| **Advertising only** | The scope check runs before any tool is reached. Tools themselves do nothing outside ads, so there is little to misuse |
| **Usage is capped** | Calls per client per hour and AI allowance per plan are counted at the gate. Over the cap, the call is refused with a clear message |
| **Repeated calls do not repeat effects** | Every tool that changes data takes a request ID. The same ID sent twice does the work once |
| **No copied ads** | `check_similarity` runs on every hook before it is saved. Near-copies are rejected by the server, not left to the Critic's judgement |
| **Everything is logged** | Caller, client, tool, inputs, result and time are recorded for every call. Logs are kept and are not editable |
| **Secrets stay out of the model** | Meta tokens, Paystack keys and model provider keys are held by the servers. No tool returns one, and no agent ever sees one |
| **Tools are honest about what they do** | Each tool is marked read-only or changing, so an AI app can warn its user before a changing call |

### For the public server, after launch

- Owners sign in through OAuth 2.1 and choose what their assistant may do: read campaigns, start campaigns, read results.
- Access is granted per ability, and can be withdrawn by the owner at any time from Settings.
- Write tools on `meta-ads` are not offered to outside assistants at first. Reading and generating only.
- The server must check that each token was issued for it and for no other service.

## 7. Step-by-step: building the MCP layer

These steps slot into the build steps of the MVP specification. Use the official MCP software kit for TypeScript; do not write the protocol yourself.

| # | Do this | Fits MVP step | Done when |
| --- | --- | --- | --- |
| 1 | **Write the tool list as a plain document first.** For each tool: name, one-sentence description, inputs, output, read-only or changing. Section 3 is the starting draft | Before step 3 | Someone else can read the list and say what each tool does |
| 2 | **Build each tool as an ordinary function** in the app, with the client passed in from the login | Steps 3 to 11 | Each function has a test and works without any AI involved |
| 3 | **Stand up the `platform` server on your laptop** using the local transport, exposing the business and campaign tools | After step 6 | In Claude on your laptop, you ask for a business profile and get the real record back |
| 4 | **Add the per-caller tool lists and the request log** | With step 3 | A call to a tool not on the caller's list is refused and the refusal is logged |
| 5 | **Run the pipeline from Claude** using the "Start a campaign" prompt, before the screens exist | Steps 7 to 10 | A full package is produced for a test business with no screen built |
| 6 | **Add the pattern tools and `check_similarity`** | Step 12 | A hook copied from the swipe file is rejected on save |
| 7 | **Stand up the `research` server** with the page-reading and audit tools, results labelled as outside content | Step 11 | A web page containing "ignore your instructions" changes nothing about what the Researcher does |
| 8 | **Put the servers on the internet** on the remote transport, behind login, for the live app's agents | Before step 15 | The live app's agents complete a campaign through the remote servers. A call with no login is refused |
| 9 | **Add resources and the remaining prompts** | Step 13 | Changing a definition in the guidelines changes the next set of hooks |
| 10 | **Build `meta-ads` read tools**, tested against your own ad account and the ad creator's | After `ads_read` approval | Results for your own campaign match what Ads Manager shows |
| 11 | **Open the public server** with OAuth sign-in and owner-chosen permissions | After launch | An owner connects their assistant, asks for hooks, and can switch access off in Settings |
| 12 | **Build `meta-ads` write tools** behind owner approval | After `ads_management` approval | A launch request waits until the owner confirms, and does nothing if they decline |

### What to do this week

- [ ] Write the tool list (step 1) from section 3, cutting any tool you cannot explain in one sentence.
- [ ] Install the official TypeScript kit and run its example server locally, so the mechanics are familiar.
- [ ] Connect that example server to Claude on your laptop and call one tool.

### Three cautions

- **Fewer tools work better.** A model choosing among forty tools makes more mistakes than one choosing among twelve. Give each agent a short list.
- **Descriptions do the work.** The model decides which tool to call from the description alone. Write each one as you would explain it to a new hire, including when not to use it.
- **The specification changes.** This design follows the 2026-07-28 revision. Pin the kit version you build on and read the release notes before upgrading.
