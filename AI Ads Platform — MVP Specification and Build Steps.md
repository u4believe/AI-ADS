# AI Ads Platform — MVP Specification and Build Steps

Nov 15, 2026 · @Believe

The MVP takes a Nigerian business owner from a short interview to a complete, ready-to-publish campaign package, and gets them onto a working ad account they own. It needs no Meta approval to launch.

## 1. MVP scope

The MVP is Stage 1 of the architecture: generate the campaign, guide the account setup, and let the owner publish in their own Ads Manager. It is sellable on its own and does not wait on any platform approval.

| In the MVP | Left for later |
| --- | --- |
| Sign-up, login, one business per account | Teams, agencies, multiple businesses |
| Subscription payment in naira through Paystack | Any handling of ad spend. Clients pay Meta, Google and TikTok directly |
| Business interview by text or voice | Reading live campaign results (`ads_read`) |
| Offer options with unit economics, owner picks one | Funnel diagnosis, test design, scaling advice |
| Five angles, owner picks three | Launching or editing ads from the app (`ads_management`) |
| Thirty hooks filtered to the best ten by a critic pass | Learned ranking model |
| Ad copy, video script, shot list, versions for Facebook, Instagram, TikTok and YouTube | Generated video. The MVP gives the brief; the owner or a creator shoots it |
| Tracking plan, including the WhatsApp case | Automatic pixel installation and verification |
| Ad account step: create a new one with guidance, or bring an existing one | Payment health monitor |
| Campaign package as a web page and PDF, with a publish guide | Creator marketplace, card-issuer integration beyond a referral link |
| Admin back office for you | Mobile app |
| Ads-only scope guard | USDC, NEAR, x402 |

**Who it is for:** a Nigerian business owner spending roughly ₦100k to ₦500k a month on ads, selling mostly through WhatsApp or Instagram, with no media buyer.

**What success looks like:** an owner signs up, pays, and within one sitting has a campaign package they understand and can publish themselves.

## 2. User journey

&#91;embedded content: user journey · 7 steps, 1 decision\]

The owner gets the campaign package before the ad account question, so they see value first. Both account paths end the same way: an ad account in the owner's name, with the owner's payment method, where they publish the ad themselves.

## 3. The ad account step

Your app can start and guide the creation of an ad account, but it cannot finish it. **The payment method must always be added by the owner on Meta's own pages.** No third-party app can add one.

| Task | Who can do it | When |
| --- | --- | --- |
| Create a Meta Business portfolio | Owner, on Meta, following your guide | MVP |
| Create the ad account | Owner, on Meta, following your guide | MVP |
| Create the ad account from inside your app | Your app, through the API, once the owner logs in with Facebook and is admin of their portfolio | Later. Needs the `business_management` permission, which requires App Review |
| Add a payment method | **Owner only, on Meta** | Always |
| Pass business verification, if Meta asks | Owner only, on Meta | Always |
| Confirm the account exists and can run ads | Your app, by reading it | Later. Needs `ads_read` |
| Publish the ad | Owner, in Ads Manager, pasting from the package | MVP |

An account created through the API starts with no payment method, and Meta limits how many ad accounts a business can create, so API creation saves a few clicks but does not remove the hard step. The guided route is enough for the MVP. See [a third-party description of the create-ad-account call](https://docs.zernio.com/ad-accounts/create-ad-account) and [the permissions that need App Review](https://www.stitchflow.com/user-management/meta-ads/api).

### Path A: the owner has no ad account

A guided wizard inside your app, one screen per step, each with a screenshot, a button that opens the right Meta page in a new tab, and an "I have done this" tick:

1. Confirm they have a Facebook profile and a Page for the business.
2. Create a Business portfolio at business.facebook.com.
3. Create an ad account inside it. **Warn them here: currency and time zone cannot be changed later.**
4. Choose the currency. Naira billing is simpler but carries 7.5% VAT; dollar billing needs a dollar card.
5. Add a payment method. Show the dollar-card referral link at this step.
6. Copy the ad account ID and paste it into your app.
7. Return to the campaign package and follow the publish guide.

### Path B: the owner already has an ad account

1. They choose "I already have an ad account".
2. They paste the ad account ID, and tick whether a payment method is already on it.
3. They go straight to the publish guide.

### Connecting with Facebook Login

Build the "Connect with Facebook" button during the MVP but keep it switched off for the public. While your Meta app is unapproved, only people you add as testers on the app can use it. Switch it on for everyone when `ads_read` is approved. At that point both paths end with a connect step, and the ticks become real checks.

### Other platforms

The MVP produces copy and briefs for TikTok and YouTube, but the guided account setup covers Meta only. Add TikTok and Google setup guides after launch, in that order.

## 4. Screens and modules

### Screens the owner sees

| Screen | What it must do |
| --- | --- |
| Landing and pricing | Explain the product in one screen, show the plans, lead to sign-up |
| Sign-up and login | Email or phone with a one-time code. No passwords to forget |
| Plan and payment | Choose a plan, pay through Paystack, see the receipt |
| Business interview | 8 to 15 questions, one per screen, text or voice answer, save and resume |
| Margin check | Show price, cost, margin and the most they can afford to pay per customer. Warn plainly if ads are unlikely to pay |
| Offer | Three offer options with the numbers for each. Owner picks or edits one |
| Angles | Five angles, each with who it is for and who it repels. Owner picks three |
| Hooks | The best ten hooks, grouped by angle, with language style shown. Owner stars the ones they like |
| Campaign package | Everything in one place: offer, angles, hooks, ad text, video scripts, shot lists, platform versions, tracking plan. Copy buttons on every block, PDF download |
| Ad account setup | Path A wizard or Path B form from section 3 |
| Publish guide | Step-by-step instructions for pasting the package into Ads Manager |
| Dashboard | Their campaigns, package history, plan status, remaining usage |
| Settings | Business details, plan, delete my data |

### Modules behind the screens

| Module | What it must do |
| --- | --- |
| Accounts | Users, one business per user, sessions, data deletion |
| Billing | Paystack plans and webhooks, plan status, receipts. A replayed webhook must never credit twice |
| Ledger | Double-entry record of subscription payments and AI costs per client. Append-only |
| AI gateway | The only path to any model. Picks the model per task, logs every request and result, records cost per client, enforces a usage cap per plan |
| Scope guard | Rejects anything that is not about advertising the owner's business, before an expensive model is called |
| Campaign pipeline | Runs the stages in order: interview, grounding, offer, angles, hooks, copy and briefs, tracking plan. Saves every stage so the owner can go back |
| Critic | Scores hooks for cliché, distinctness, language style and three-second fit. Discards the bottom half and asks for better ones |
| Compliance check | Flags claims Meta is likely to reject: guaranteed results, before-and-after health claims, personal attributes |
| Pattern library | Holds the hand-built swipe file and, later, the ad creator's patterns. Supplies relevant patterns to the pipeline by business type |
| Package builder | Assembles the stages into the web package and the PDF |
| Ad account setup | Wizard state per owner, the stored ad account ID, the switched-off Facebook connect |
| Admin back office | For you only: list of clients, their packages, AI cost per client, failed generations, and a way to run the pipeline on a client's behalf |

### Rules that apply everywhere

- Every stage has a fixed input and output format. The owner never types into an open chat box.
- Every AI output is saved with the prompt version and model that produced it.
- The owner approves the offer and the angles before anything is built on them.
- Nothing is sent to Meta by the app in the MVP.

## 5. Data the app stores

| Record | What it holds | Notes |
| --- | --- | --- |
| User | Email or phone, login sessions |  |
| Business | Name, business type, what they sell, price, cost, how they deliver and take payment, where customers convert (WhatsApp, site, DM) | This is the client ID used everywhere else |
| Interview | Every question and answer, the voice recording and its transcript | Kept so the pipeline can be rerun |
| Plan and payments | Plan, status, renewal date, Paystack references |  |
| Ledger entries | Each payment and each AI cost, as paired debit and credit rows | Never edited or deleted |
| Campaign | One per campaign the owner starts, with its current stage |  |
| Offer, angles, hooks, copy, briefs | The output of each stage, linked to its campaign | Each hook tagged with angle, language style, hook type and platform |
| Selections | Which offer, angles and hooks the owner picked or starred | Free feedback from day one. Do not skip this |
| Generation log | Every AI request: stage, prompt version, model, input, output, cost, critic scores | Your quality record and future training signal |
| Ad account | Platform, ad account ID, currency, which path they took, wizard progress, connect status | No passwords or card details, ever |
| Pattern | One per pattern in the library: business type, hook type, language style, offer type, proof type, strength, date last seen | No client names, no copied ad text |
| Outcome | Empty in the MVP. Later holds results per hook once accounts are connected | Create the place for it now |

### What the app never stores

- Card numbers, bank details or Meta passwords
- Customer lists, customer chats or lead details from the owner's business
- Other advertisers' ad text copied word for word

### Where it lives

One Postgres database for everything above, with the vector extension for the pattern library. One file storage bucket for voice recordings, PDFs and, later, creative files. Daily backups from the first day there is a paying client.

## 6. Step-by-step build

Fifteen steps for one engineer, roughly 12 to 14 weeks. Each step ends with a check you can run. Do not start a step until the one before it passes.

### What to build with

| Layer | Choice |
| --- | --- |
| Language | TypeScript throughout |
| Web app | Next.js with Tailwind, reusing the Sweep Console dashboard shell |
| Database | Postgres with the pgvector extension |
| Background jobs | A queue that lives in Postgres, such as pg-boss |
| File storage | S3, Cloudflare R2 or Supabase Storage |
| Payments | Paystack |
| AI | Two model providers on direct accounts, one primary and one backup, plus a speech-to-text service |
| Hosting | Railway, Fly.io or Vercel plus a managed Postgres |

### Before step 1, already under way

- [ ] Meta developer account created and Business Verification submitted
- [ ] Lawyer booked
- [ ] Swipe file started by hand: 20 to 30 ads each for three business types
- [ ] Model provider and Paystack accounts open

### The steps

| # | Build | Done when |
| --- | --- | --- |
| 1 | **Project skeleton.** Repository, web app, database, hosting, one-time-code login, a business record per user | You can sign up on the live URL, log in, and see an empty dashboard |
| 2 | **Ledger and billing.** Double-entry ledger ported from Sweep Console, Paystack plans, webhook handling | A test payment activates a plan. Sending the same webhook twice changes nothing. Debits equal credits for every transaction |
| 3 | **AI gateway.** One internal service every model call goes through: model choice per task, request log, cost recorded to the ledger per client, usage cap | One test request is logged with its cost against a client. A request over the cap is refused |
| 4 | **Scope guard.** A cheap check in front of the gateway | "Write my school assignment" is refused. "Write an ad for my shoe shop" passes |
| 5 | **Test set and checks.** Ten made-up but realistic Nigerian businesses, plus automatic checks on output format and length | One command runs all ten through a stage and reports passes and failures |
| 6 | **Business interview.** The questions, branching by business type, voice answers transcribed, answers saved in a fixed format | You complete the interview by voice on a phone and the saved record is complete and correct |
| 7 | **Margin check and offer stage.** Calculation of margin and affordable cost per customer, three offer options, owner approval | For each of the ten test businesses, the numbers are right and the three offers are clearly different |
| 8 | **Angle stage.** Five angles drawing on the objections from the interview, owner picks three | A reviewer agrees the five angles are five different ideas, for at least eight of the ten test businesses |
| 9 | **Hooks and critic.** Thirty hooks, critic scoring, regeneration, best ten shown | Each of the ten is under 12 words, fits its angle, and none repeats another. Pidgin hooks read naturally to a Nigerian reviewer |
| 10 | **Copy and briefs.** Ad text, video script with timings, shot list, versions for each platform, compliance check | A video editor can shoot from the brief without asking a question |
| 11 | **Tracking plan.** Instructions matched to how the business converts, including the WhatsApp case | The plan for a WhatsApp-only business is different from the plan for a website business, and both are followable |
| 12 | **Pattern library.** Load the swipe file, retrieve patterns by business type, feed them to the angle and hook stages | Hooks for a food business change visibly when food patterns are added to the library |
| 13 | **Campaign package and publish guide.** Web view with copy buttons, PDF export, the guide to pasting into Ads Manager | You publish a real ad on your own account using only the package and the guide |
| 14 | **Ad account setup.** Path A wizard, Path B form, referral link, Facebook connect built but switched off | A person with no ad account reaches a working one using only the wizard. A tester account can connect |
| 15 | **Admin back office and pilot.** Client list, costs, failed runs, run-on-behalf. Then ten real businesses, hand-held | Ten owners have each published an ad from a package. You have a list of where each one got stuck |

### Notes on the order

- Steps 1 to 5 are plumbing and take about three weeks. Nothing visible comes out of them, and they are what make the rest safe to change.
- Steps 6 to 11 are the product. Run each one by hand in a chat window on two real businesses before building the screen for it.
- Step 12 can start as soon as the swipe file has a few dozen entries. The ad creator's data joins the same library when it arrives.
- Step 15 is not optional. Ten hand-held pilots will change the interview questions and the publish guide more than any amount of design.

## 7. Launch checklist and what comes after

### Before opening sign-ups

- [ ] Ten pilot owners have published an ad from a package
- [ ] Terms of service and privacy policy written and reviewed by the lawyer, including consent to use de-identified results to improve the product
- [ ] "Delete my data" works end to end
- [ ] The lawyer has confirmed in writing that the bring-your-own-account model needs no CBN payment licence
- [ ] Pricing set from real AI cost per package, measured during the pilot
- [ ] Usage caps tested, so one client cannot run up unlimited AI cost
- [ ] Daily database backups running and a restore tested once
- [ ] Error alerts reach your phone
- [ ] Each step of onboarding and the wizard is measured, so you can see where owners drop off
- [ ] A support channel exists, most likely WhatsApp, and someone answers it

### In parallel with the build

| Item | Why it cannot wait |
| --- | --- |
| Meta Business Verification | Gates every permission. One to three weeks |
| `ads_read` App Review, submitted on its own | Unlocks connecting accounts and reading results. Two to six weeks |
| The ad creator's data, following the Phase 1 kit | Feeds the pattern library in step 12 |
| Dollar-card referral partnership | The payment step is where most owners will get stuck |

### After the MVP, in order

1. **Switch on Facebook connect** when `ads_read` is approved. The wizard's ticks become real checks.
2. **Read results.** Show each owner how their published hooks performed, and record outcomes against hooks.
3. **Payment health alerts** for declined cards and disabled accounts.
4. **Diagnosis.** Tell the owner where their funnel is breaking.
5. **TikTok and Google** account setup guides, then connections.
6. **Apply for `ads_management`** and build launching from the app, behind owner approval.
7. **Create ad accounts from the app** through the API, once `business_management` is approved.

### Three questions this document leaves open

- [ ] What is the plan price? It depends on measured AI cost per package from the pilot.
- [ ] Which three business types does the MVP serve first?
- [ ] Is login by phone number, email, or both?
