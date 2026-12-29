import { expect, test, type Page } from "@playwright/test";
import { loginAs, open } from "./lib/auth.mjs";
import { api, client, NAMES, ORG_A } from "./lib/env.mjs";

// Format colours, as in tailwind.config.ts.
const ODI = "rgb(27, 53, 80)";
const TEST = "rgb(24, 24, 27)";
const INDIV = "rgb(61, 34, 56)";

const setFeature = (token: string, orgId: string, key: string, on: boolean) =>
  client().mutation(api.orgs.setFeature, { token, orgId, key, on });

const bgOf = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);

/** Home's live card for this match: the box around its watch link. */
async function heroBg(page: Page, matchId: string) {
  const link = page.locator(`a[href="/matches/${matchId}/watch"]`).first();
  await expect(link).toBeVisible();
  return link.evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor);
}

async function live(token: string, matchId: string) {
  return client().query(api.scoring.liveState, { token, matchId });
}

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(1);
}

test("ODI: picker, change batters before the first ball", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    if (!/access control checks/.test(e.message)) errors.push(e.message);
  });
  const { token, orgId } = await loginAs(page, "organiser", ORG_A);
  const shots = `e2e/out/shots/${info.project.name}-format`;
  let matchId: string | undefined;
  try {
    await setFeature(token, orgId, "testMatches", true);
    await open(page, "/matches/new");
    await expect(page.getByRole("heading", { name: "What are we playing?" })).toBeVisible();
    for (const word of [/^ODI/, /^TEST/, /^INDIVIDUALS/]) {
      await expect(page.getByRole("button", { name: word })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: /^ODI \d+ ov$/ })).toBeVisible();
    await noSidewaysScroll(page);
    // The question on top, the tiles low in thumb reach, nothing overlapping.
    const title = (await page.getByRole("heading", { name: "What are we playing?" }).boundingBox())!;
    const tiles = page.getByRole("button", { name: /^(ODI|TEST|INDIVIDUALS)/ });
    const top = (await tiles.first().boundingBox())!;
    const bottom = (await tiles.last().boundingBox())!;
    expect(title.y + title.height).toBeLessThan(top.y);
    expect(bottom.y + bottom.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    expect(page.viewportSize()!.height - (bottom.y + bottom.height)).toBeLessThan(80);
    await page.screenshot({ path: `${shots}-01-picker.png` });

    // One tap, straight on. Back returns to the picker.
    await page.getByRole("button", { name: /^ODI/ }).click();
    await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Individuals", exact: true })).toHaveCount(0);
    await page.waitForTimeout(450);
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("heading", { name: "What are we playing?" })).toBeVisible();
    await page.getByRole("button", { name: /^ODI/ }).click();
    await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible();
    // A step ignores taps in its first 400 ms (no double tap falls through).
    await page.waitForTimeout(450);

    for (const n of [NAMES.organiser, NAMES.admin2, NAMES.player, NAMES.junior, NAMES.visitor]) {
      await page.getByRole("button", { name: new RegExp(`^${n}`) }).first().click();
    }
    await page.screenshot({ path: `${shots}-02-who.png` });
    await page.getByRole("button", { name: /^Next · 5 playing/ }).click();
    await expect(page.getByRole("heading", { name: "Teams" })).toBeVisible();
    await page.waitForTimeout(450);
    await page.getByRole("button", { name: /^Next · \d v \d/ }).click();
    await expect(page.getByRole("heading", { name: "Start" })).toBeVisible();
    await page.getByRole("button", { name: "Team E2E", exact: true }).first().click();
    const line = page.getByRole("button", { name: /^ODI · \d+ overs · / }).first();
    await line.click();
    await expect(page.getByText("Format", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Two", exact: true }).click();
    await page.screenshot({ path: `${shots}-03-start.png`, fullPage: true });
    await page.getByRole("button", { name: "Start scoring" }).click();
    await page.waitForURL(/\/score/);
    matchId = page.url().match(/matches\/([^/]+)\/score/)![1];

    await expect(page.getByRole("button", { name: "Change striker" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Change non-striker" })).toBeVisible();
    expect(await bgOf(page, "header")).toBe(ODI);
    await noSidewaysScroll(page);
    await page.screenshot({ path: `${shots}-04-pad-odi-before-first-ball.png` });

    const s = await live(token, matchId);
    const batting = (s.live.battingSide === "A" ? s.sideA : s.sideB).players;
    const striker = s.live.striker.displayName;
    const non = s.live.nonStriker.displayName;
    const bowler = s.live.bowler.displayName;
    const spare = batting.find(
      (p: { displayName: string }) => ![striker, non, bowler].includes(p.displayName),
    )?.displayName;

    // A new striker from the batting side.
    await page.getByRole("button", { name: "Change striker" }).click();
    await expect(page.getByText("On strike", { exact: true }).last()).toBeVisible();
    // The bowler is not on offer.
    await expect(page.getByRole("button", { name: new RegExp(`^${bowler}`) })).toHaveCount(0);
    await page.screenshot({ path: `${shots}-05-change-striker-sheet.png` });
    if (spare) {
      await page.getByRole("button", { name: new RegExp(`^${spare}`) }).click();
      await expect.poll(async () => (await live(token, matchId!)).live.striker.displayName).toBe(spare);
    }
    const strikerNow = spare ?? striker;

    // The player at the other end: they swap.
    await page.getByRole("button", { name: "Change striker" }).click();
    await page.getByRole("button", { name: new RegExp(`^${non}.*Swap ends`) }).click();
    await expect
      .poll(async () => {
        const l = (await live(token, matchId!)).live;
        return [l.striker.displayName, l.nonStriker.displayName];
      })
      .toEqual([non, strikerNow]);
    await page.screenshot({ path: `${shots}-06-after-swap.png` });

    // And the non-striker on their own.
    await page.getByRole("button", { name: "Change non-striker" }).click();
    await expect(page.getByText("Non-striker", { exact: true }).last()).toBeVisible();
    const pick = batting
      .map((p: { displayName: string }) => p.displayName)
      .find((n: string) => ![non, strikerNow, bowler].includes(n));
    if (pick) {
      await page.getByRole("button", { name: new RegExp(`^${pick}`) }).click();
      await expect.poll(async () => (await live(token, matchId!)).live.nonStriker.displayName).toBe(pick);
    } else {
      await page.getByRole("button", { name: "Cancel" }).click();
    }

    // One ball and the Change buttons are gone.
    await page.getByRole("button", { name: "1", exact: true }).click();
    await expect(page.getByRole("button", { name: "Change striker" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Change non-striker" })).toHaveCount(0);
    await page.screenshot({ path: `${shots}-07-pad-after-first-ball.png` });

    // The innings line is plain text: no format switch on the pad.
    await expect(page.getByText(/^Innings 1 · /).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Innings 1 · / })).toHaveCount(0);

    await open(page, "/home");
    expect(await heroBg(page, matchId)).toBe(ODI);
    await page.screenshot({ path: `${shots}-11-home-live-odi.png` });
    await open(page, `/matches/${matchId}/watch`);
    expect(await bgOf(page, "header")).toBe(ODI);
    await page.screenshot({ path: `${shots}-12-watch-odi.png` });
  } finally {
    if (matchId) await client().mutation(api.matches.remove, { token, matchId });
    await setFeature(token, orgId, "testMatches", false);
  }
  expect(errors).toEqual([]);
});

test("Test: ink header on the pad, Home and watch", async ({ page }, info) => {
  const { token, orgId } = await loginAs(page, "organiser", ORG_A);
  const shots = `e2e/out/shots/${info.project.name}-format`;
  const players = await client().query(api.players.listOrgPlayers, { token, orgId });
  const id = (n: string) => players.find((p: { displayName: string }) => p.displayName === n).userId;
  let matchId: string | undefined;
  try {
    await setFeature(token, orgId, "testMatches", true);
    const made = await client().mutation(api.matches.create, {
      token, orgId, format: "test", overs: 100, durationMinutes: 60,
      sideAPlayerIds: [id(NAMES.organiser), id(NAMES.admin2)],
      sideBPlayerIds: [id(NAMES.player), id(NAMES.junior), id(NAMES.visitor)],
    });
    matchId = made.matchId;
    await client().mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
    await client().mutation(api.scoring.startInnings, {
      token, matchId, strikerId: id(NAMES.organiser), nonStrikerId: id(NAMES.admin2),
      openingBowlerId: id(NAMES.player),
    });

    await open(page, `/matches/${matchId}/score`);
    await expect(page.getByText(/^Innings 1 of 4 · /).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Innings 1 of 4 · / })).toHaveCount(0);
    expect(await bgOf(page, "header")).toBe(TEST);
    await noSidewaysScroll(page);
    await page.screenshot({ path: `${shots}-20-pad-test.png` });

    await open(page, "/home");
    expect(await heroBg(page, matchId)).toBe(TEST);
    await page.screenshot({ path: `${shots}-21-home-live-test.png` });
    await open(page, `/matches/${matchId}/watch`);
    expect(await bgOf(page, "header")).toBe(TEST);
    await page.screenshot({ path: `${shots}-22-watch-test.png` });
  } finally {
    if (matchId) await client().mutation(api.matches.remove, { token, matchId });
    await setFeature(token, orgId, "testMatches", false);
  }
});

test("Individuals: plum header, one Change", async ({ page }, info) => {
  const { token } = await loginAs(page, "organiser", ORG_A);
  const shots = `e2e/out/shots/${info.project.name}-format`;
  let matchId: string | undefined;
  try {
    await open(page, "/matches/new");
    // Test matches off here: two tiles.
    await expect(page.getByRole("button", { name: /^TEST/ })).toHaveCount(0);
    await page.screenshot({ path: `${shots}-30-picker-no-test.png` });
    await page.getByRole("button", { name: /^INDIVIDUALS/ }).click();
    await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible();
    await page.waitForTimeout(450);
    for (const n of [NAMES.organiser, NAMES.admin2, NAMES.player]) {
      await page.getByRole("button", { name: new RegExp(`^${n}`) }).first().click();
    }
    await page.getByRole("button", { name: /^Next · 3 playing/ }).click();
    await expect(page.getByText("Batting order")).toBeVisible();
    const start = page.getByRole("button", { name: "Start scoring" });
    if (await start.isDisabled()) {
      await page.getByRole("button", { name: /^Bowler/ }).click();
      await page.getByRole("button", { name: NAMES.admin2, exact: true }).click();
    }
    await start.click();
    await page.waitForURL(/\/score/);
    matchId = page.url().match(/matches\/([^/]+)\/score/)![1];

    await expect(page.getByText(/^Individuals ·/).first()).toBeVisible();
    expect(await bgOf(page, "header")).toBe(INDIV);
    await expect(page.getByRole("button", { name: /^Individuals ·/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Change batter" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Change non-striker" })).toHaveCount(0);
    await page.screenshot({ path: `${shots}-31-pad-individuals.png` });

    await open(page, "/home");
    expect(await heroBg(page, matchId)).toBe(INDIV);
    await page.screenshot({ path: `${shots}-32-home-live-individuals.png` });
    await open(page, `/matches/${matchId}/watch`);
    expect(await bgOf(page, "header")).toBe(INDIV);
    await page.screenshot({ path: `${shots}-33-watch-individuals.png` });
  } finally {
    if (matchId) await client().mutation(api.matches.remove, { token, matchId });
  }
});
