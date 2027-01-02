# Gully Cricket (app repo)

## Working rule - read first: build for every community

Many communities use this app, each with its own ground, rules and scoring.
One community's data is a test case, never the source of a rule.

1. **Never hardcode a number taken from one community's data** (for
   example "a wicket is worth 12 runs"). Derive it from each community's own
   data in the window, or make it a setting with a default that fits most
   communities.
2. **Every major feature gets an on/off switch** in Settings, Extra features
   (`convex/lib/features.ts`). The default fits most communities.
3. **Plan for scale:** hundreds of communities and years of matches. Name the
   read cost of every new board or query.

Before you build, list every number in the design. Mark each one as derived
per community, a setting, or a true constant with a one-line reason.

---

Mobile-first **gully cricket scoring app**. Public name **Gully Cricket**;
repo/package still `cricket-scoring`. The product is the scoring UX — score
an over with one thumb: tap ball outcome → instant register → next ball.
Everything else (leaderboards, player profiles, match stories) is read-model
on top of the ball log.

Any active org member can create matches, score, and use Practice mode
(Profile → Settings). An **admin** also approves PIN resets, sends the invite
link, removes members, and runs the Community and Extra features groups in
Settings: the name, admins, invite link, Guests (show guests on Leaders; the tag is `visitor` in code),
seasons, grounds, and the Series, Test matches, Impact players, Compare players, The Roast
and junior board switches. The platform owner (`users.isPlatformAdmin`) also sees All
communities on `/admin`, where a community can be closed or opened again.

**Stack:** Next.js 14 (App Router) · TypeScript · Tailwind · Convex · Netlify
**Live:** https://gullycricket.space
**GitHub:** `krishna-goutham-tls/gully-cricket-app` (public, MIT). `main`
requires a pull request — do not push it directly.

---

## This repo is public

Treat every file as if a stranger will read it tomorrow. That is the rule.

**Never commit**

- `.env.local`, Convex deploy keys, `PIN_PEPPER`
- Phone numbers, PINs, player dumps, `backups/`
- Anything copied from the live Convex or Netlify dashboards

**If you are not sure it is a secret, it is.** Leave it out. Say so in the PR.
A warning in chat is better than a key on GitHub.

Forks start empty. Do **not** point a fork at the live Convex deployments
(`posh-mastiff-400`, `dusty-jellyfish-63`) unless you maintain
gullycricket.space. Those names in this file are for *this* product, not
for your copy.

Git line for *this* product (Krishna / agents):

`dev` (local) → `origin/dev` → `staging` → `main`

- All work lands on local **`dev`**. No extra feature branches unless he asks.
- Commit locally. Do **not** `git push` until he says the batch is ready.
- First push is **`dev`** (remote). Then promote **`dev` → `staging`**, then
  **`staging` → `main`**. `main` is live; Netlify builds it. `main` requires
  a PR.
- Strangers fork and open a PR. We do not invent a new branch per tiny fix.

A GitHub push can fire Netlify and burn credits. Wait until he is convinced
there is enough to go out.

---

## Router — where to look

Read the file for what you're doing. Don't read them all.

| Need | File |
|------|------|
| Scoring engine, rules, schema | `convex/lib/scoring.ts`, `convex/lib/rules.ts`, `convex/schema.ts`, `convex/scoring.ts` |
| Convex + Netlify deploy wiring | the Convex rules below |
| How to run a copy | `README.md` |
| Colour, type, buttons, PWA spacing | `design-bible.md` — **read it before any UI change** |

---

## Commands

```bash
npm run dev             # Dev server on :3000 (uses .env.local)
npm run build           # Production build
npm run lint            # ESLint
npm run typecheck       # tsc --noEmit
npx convex dev --once   # Push convex/ to DEV (posh-mastiff-400)
npx convex deploy --yes # Push convex/ to PROD — see the rules below
```

---

## Testing and staging

```bash
npm test                # Server tests (tests/convex), no deployment needed
npm run e2e:seed        # Test accounts and communities on Convex dev, safe to rerun
npm run e2e             # Browser tests against local next dev and Convex dev
E2E_BASE_URL=https://staging--boundary-os.netlify.app npm run e2e   # Same, on staging
```

- Staging is `staging--boundary-os.netlify.app`, on the Convex **dev** database.
  PR previews also use Convex dev. Only `main` builds use prod (`netlify.toml`).
- Test numbers and the PIN live in `.env.local` as `E2E_PHONE_PREFIX` and `E2E_PIN`.
  Never commit them. The scripts refuse any database except Convex dev, and
  `e2e:guard` refuses a deployment without `E2E_ALLOWED`.
- Run tests before a staging push. Run them again on staging after it.

---

## Convex deploys — the rules

**One Convex project: `cricket-scoring-app`.** Two deployments inside it. The
values are NOT interchangeable. **Netlify does not push Convex.** A push to
`main` only rebuilds the Next.js app.

| | Deployment | How to push |
|---|---|---|
| **Dev** | `posh-mastiff-400` | `npx convex dev --once` (uses `.env.local`) |
| **Prod** | `dusty-jellyfish-63` | `npx convex deploy --yes` with the **prod** key |

1. After any `convex/` change, push DEV first (`npx convex dev --once`).
2. When the work is ready to go live, push PROD **yourself**, then merge a
   PR to `main` so Netlify rebuilds the app against the new functions.
   Tournament start/bin allows walk-ons; each XI must still include a player
   from that series team.
3. **`npx convex deploy` always means prod.** Never run it to "sync dev".
4. Local `.env.local` has `CONVEX_DEPLOYMENT=dev:posh-mastiff-400` and a **dev**
   `CONVEX_DEPLOY_KEY`. That key would send `npx convex deploy` to the wrong
   place. For prod, prefix the **prod** key (the commented `prod:dusty-jellyfish-63`
   line in `.env.local`) and do not write it back into the file:
   `CONVEX_DEPLOY_KEY='prod:…' npx convex deploy --yes`
5. **Never put a prod deploy key in `.env.local` as the active key.**
6. **Never run `npx convex dev` without `--once` to "get set up"** — that is how
   two orphan Convex projects got created.
7. If the dashboard and these docs disagree, believe the dashboard and fix
   the docs. Do not invent a third project.
8. **Leaders, Records and profiles read stat stamps**, not the ball log. After a
   prod deploy that adds or changes stamps (new fields, fold rules, points), run
   `stats:backfillStamps` per community (repeat with `cursor` until `isDone`), then
   `stats:checkStamps` — empty `mismatches` is a pass — before merging to `main`.
   Until the backfill runs, boards on prod read empty. The first stamp of a
   match also freezes its juniors (`matches.juniorIds`) from today's tags.
   The landing counter and the Records community card read stored totals
   (`siteTotals`, `communityTotals`, `matchStats.totals`), moved where stamps
   are written. After a deploy that adds them, run `stats:backfillTotals` per
   community (repeat with `cursor` until `isDone`; `dryRun` first), then
   `stats:checkTotals` per community and once with no `orgId` for the site row.
9. **Krishna does not run CLI.** Never ask him to run a deploy, query or key
   command. His "ship" in the session is the go-ahead; the agent does the rest.
10. **Schema changes only add.** New fields go in as `v.optional`. To remove or
    rename a field or table: deploy the new shape beside the old, migrate the
    data, then remove the old one in a later deploy. Convex refuses a deploy
    whose schema existing prod documents fail; treat that as a stop, not a
    thing to force.
11. **Prod release order:** dev push + typecheck + lint + build pass → Convex
    prod deploy → rule 8 backfill and check → merge `staging` → `main` → after
    Netlify finishes, load the public pages (landing, a public live link) and
    confirm they render. Then push the new version to open apps, so they show
    "Gully has an update": `npx convex run appVersion:set '{"version":"<main
    merge commit sha>"}'` with the prod key. Netlify bakes `COMMIT_REF` into
    the build, so the value is the full sha of the commit on `main`. Logged-in screens stay "not browser-verified"; name
    what Krishna should eyeball.
12. **Rollback:** revert the commit on `dev`, redeploy Convex prod from it, and
    ship the revert through the same PR path. Never delete prod data to undo a
    release.

Netlify `NEXT_PUBLIC_CONVEX_URL` is set in `netlify.toml` to the prod deployment
so the live bundle talks to `dusty-jellyfish-63`. Do not set
`CONVEX_DEPLOY_KEY` on Netlify for the build — it is unused now.

---

## Non-negotiables

- **The ball log is append-only.** Everything replays from it; undo depends on
  it. A fix that rewrites history is the wrong fix.
- **Nothing gets added to the score pad**, except Catch Drop (CD) and the
  Change buttons under the batters before the first ball, both of which
  Krishna asked for. New inputs otherwise go to post-match surfaces, never
  mid-over.
- **`recomputeAndPersist` (`convex/scoring.ts`) changes with extreme care.**
- **Prod stays not browser-verified.** Agents log in only on Convex dev, with the
  test accounts below. Name what Krishna should eyeball on prod. Never claim a UI
  change works because it compiled.

---

## UI and UX — how to decide where something goes

**Read `design-bible.md` first.** Tokens, type, control sizes, and PWA
padding live there. Do not invent a new height, radius, or colour. If
the bible and this section disagree, the bible wins on look; this
section still wins on *where* a number goes.

This app is used one-handed, on a phone, often in sun, between overs. New
numbers do not get a new tab by default.

- **Few clicks.** If the player is already on a screen, the fact belongs
  there. Do not add a filter, a settings page, or a second hop to reveal
  one number.
- **Breathable, not rushed.** Empty space is doing work. Do not fill a
  gap because a stat exists. One new fact per surface, with air around it.
- **Mobile real estate decides the home.** The profile header is four
  numbers today (matches, runs, wickets, catches). If a new fact fits as
  a line under one of those, it lives there. The Leaders tab is already a
  two-level board — a new discipline tab is a last resort, not a first
  home for a career stat.
- **Prefer reading over configuring.** Defaults should match how the group
  already argues. Toggles are for the exception (Show guests on Leaders),
  not for the main number.
- **Copy names the thing people say.** Win–loss, not "attribution rate".
  Guest, not "uncredited walk-on".

If a proposed UI needs a legend to be understood, it is the wrong UI.
