# Working as two teams: web and mobile

**You** own the web app, the back end and the services. **The mobile developer** owns `android/` (and `ios/` later)
and, with you, the mobile API. `.github/CODEOWNERS` makes GitHub ask the right person to review each change.

## The contract between you
- The app talks only to the **mobile API** (`/api/v1`), served by the mobile service (`src/services/mobile`).
- Its shapes are written in `src/services/mobile/contract.ts`; `npm run api:spec` writes them to
  `docs/api/openapi.json`, which the mobile developer builds against. CI fails if the two disagree.
- `test/mobile-contract.test.ts` runs a whole campaign through the mobile service and checks every answer against
  the contract, so a back-end change that would break the app fails before it is merged.
- **Rules:** add fields freely; never rename or remove a field or change its type; a breaking change goes into
  `/api/v2`, and `/api/v1` keeps working until no supported app version uses it (old versions stay on phones for
  months). Changes to the mobile API need both of you to approve.

## What stays independent, and what is shared on purpose
- **Screens (UI/UX)**: fully independent. The web app's pages (`src/app`) and the app (`android/`) share no UI code.
- **App logic**: independent. Screen flow, polling, offline behaviour and how answers are shaped for the app live in
  `android/` and `src/services/mobile/` (`view.ts`, `router.ts`).
- **Business rules**: shared on purpose, in core (offer pricing, the margin check, the interview's required questions,
  campaign steps, allowances, payments), so both apps always give an owner the same answer. A difference the app needs
  in what it shows goes in the mobile service; a real difference in the rules becomes an explicit option in core.
- **Deploys**: the mobile service deploys on its own; the app ships through Google Play on its own schedule. With
  `MOBILE_API_URL` set, the web app stops serving `/api/v1`, so the app only ever talks to its own service.
- **Monitoring**: each app is measured on its own (/admin/usage, and per-app SLIs at /admin/sli).

## Day to day
1. Work on a branch; open a pull request; CI checks the back end, the contract and the Android app.
2. A new screen that needs new data: agree the fields first, add them to `contract.ts` and `router.ts`, merge that,
   then build the screen against staging.
3. Releases are separate: the web and services deploy when merged; the app ships through Google Play on its own
   schedule.

## Staging
A copy of Craft for trying changes before real owners see them:
- A second Railway environment ("staging") with the same services, `CRAFT_ENV=staging`, its own `CRAFT_SERVICE_SECRET`.
- Its own Supabase project (not the live one), Paystack **test** keys, `AIADS_FAKE_AI=1` or a small OpenRouter key.
- The mobile developer builds against it: `./gradlew assembleDebug -Pcraft.apiBase=https://<staging mobile API>`.
- Never copy real owners' data into staging.

## What each of you needs
- Mobile developer: GitHub access (pull requests, no direct push to main), the staging addresses, a Firebase project
  for push (Android app `ng.craft.app`), and later the Google Play Console. No live database or production keys.
- You: everything else. Production secrets stay in Railway, never in the repository or in chat.
