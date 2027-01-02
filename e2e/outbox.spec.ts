import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { loginAs, open } from "./lib/auth.mjs";
import { api, client, NAMES, ORG_A } from "./lib/env.mjs";

/**
 * A weak signal at the ground: the connection stays open but nothing the
 * phone sends gets through. The pad must keep taking balls, and every ball
 * must reach the server once the signal is back.
 */
function weakSignal(page: Page) {
  const state = { hold: false, held: [] as Array<string | Buffer>, server: null as WebSocketRoute | null };
  return {
    async install() {
      await page.routeWebSocket(/convex\.cloud/, (ws) => {
        const server = ws.connectToServer();
        state.server = server;
        ws.onMessage((m) => {
          if (state.hold) state.held.push(m);
          else server.send(m);
        });
      });
    },
    drop() {
      state.hold = true;
    },
    /** The signal comes back without the old connection's messages. */
    lose() {
      state.hold = false;
      state.held.splice(0);
    },
    restore() {
      state.hold = false;
      const msgs = state.held.splice(0);
      for (const m of msgs) state.server?.send(m);
    },
  };
}

async function newMatch(token: string, orgId: string) {
  const c = client();
  const players: Array<{ userId: string; displayName: string }> = await c.query(
    api.players.listOrgPlayers,
    { token, orgId },
  );
  const id = (n: string) => players.find((p) => p.displayName === n)!.userId;
  const sideA = [id(NAMES.organiser), id(NAMES.admin2)];
  const sideB = [id(NAMES.player), id(NAMES.visitor)];
  const made = await c.mutation(api.matches.create, {
    token, orgId, sideAPlayerIds: sideA, sideBPlayerIds: sideB, overs: 2,
  });
  const matchId = made.matchId ?? made;
  await c.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
  await c.mutation(api.scoring.startInnings, {
    token, matchId, strikerId: sideA[0], nonStrikerId: sideA[1], openingBowlerId: sideB[0],
  });
  return matchId as string;
}

const serverScore = async (token: string, matchId: string) => {
  const s = await client().query(api.scoring.liveState, { token, matchId });
  return { runs: s.live.totalRuns, balls: s.live.legalBalls };
};

const key = (page: Page, label: string) => page.getByRole("button", { name: label, exact: true });
const waitingChips = (page: Page) => page.locator('[aria-label="Sending"]');

test("a weak signal never locks the pad, and every ball lands once", async ({ page }, info) => {
  const net = weakSignal(page);
  await net.install();
  const { token, orgId } = await loginAs(page, "organiser", ORG_A);
  const matchId = await newMatch(token, String(orgId));
  try {
    await open(page, `/matches/${matchId}/score`);
    await expect(key(page, "4")).toBeEnabled();
    await expect(page.getByText(`On strike`)).toBeVisible();

    net.drop();
    await key(page, "1").click();
    await key(page, "4").click();
    await key(page, "0").click();
    // Three balls waiting, the pad still takes taps, and the score counts them.
    await expect(waitingChips(page)).toHaveCount(3);
    await expect(key(page, "6")).toBeEnabled();
    await expect(page.getByText("5/0", { exact: true })).toBeVisible();
    await page.screenshot({ path: `e2e/out/shots/${info.project.name}/outbox-waiting.png` });

    // Undo takes back the last waiting ball.
    await page.getByRole("button").filter({ has: page.locator("svg.lucide-undo2") }).click();
    await expect(waitingChips(page)).toHaveCount(2);

    // The over's last ball needs a new bowler, so the pad waits there.
    // A double tap on the over's last ball adds one ball, not two.
    for (let i = 0; i < 3; i++) await key(page, "0").click();
    await key(page, "0").dblclick();
    await expect(waitingChips(page)).toHaveCount(6);
    await expect(key(page, "1")).toBeDisabled();
    expect(await serverScore(token, matchId)).toEqual({ runs: 0, balls: 0 });

    net.restore();
    await expect(waitingChips(page)).toHaveCount(0, { timeout: 20_000 });
    expect(await serverScore(token, matchId)).toEqual({ runs: 5, balls: 6 });
  } finally {
    await client().mutation(api.matches.remove, { token, matchId });
  }
});

test("balls waiting when the app reloads are sent after it, once", async ({ page }) => {
  const net = weakSignal(page);
  await net.install();
  const { token, orgId } = await loginAs(page, "organiser", ORG_A);
  const matchId = await newMatch(token, String(orgId));
  try {
    await open(page, `/matches/${matchId}/score`);
    await expect(key(page, "4")).toBeEnabled();
    net.drop();
    await key(page, "2").click();
    await key(page, "6").click();
    await expect(waitingChips(page)).toHaveCount(2);

    // Android closes the app before anything got out; the signal is back
    // when it opens again, so only the phone's saved outbox can deliver them.
    net.lose();
    await page.reload();
    await expect.poll(() => serverScore(token, matchId), { timeout: 20_000 }).toEqual({ runs: 8, balls: 2 });
    await expect(waitingChips(page)).toHaveCount(0);
  } finally {
    await client().mutation(api.matches.remove, { token, matchId });
  }
});

test("balls kept on a phone while another phone scored are refused, not added on top", async ({ page }) => {
  const net = weakSignal(page);
  await net.install();
  const { token, orgId } = await loginAs(page, "organiser", ORG_A);
  const matchId = await newMatch(token, String(orgId));
  try {
    await open(page, `/matches/${matchId}/score`);
    await expect(key(page, "4")).toBeEnabled();
    net.drop();
    await key(page, "2").click();
    await key(page, "6").click();
    await expect(waitingChips(page)).toHaveCount(2);

    // Meanwhile the match goes on from another phone.
    await client().mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    net.lose();
    await page.reload();
    await expect(page.getByText(/score moved on/)).toBeVisible({ timeout: 20_000 });
    await expect(waitingChips(page)).toHaveCount(0);
    expect(await serverScore(token, matchId)).toEqual({ runs: 1, balls: 1 });
  } finally {
    await client().mutation(api.matches.remove, { token, matchId });
  }
});

test("balls keep sending after the scorer leaves the pad", async ({ page }) => {
  const net = weakSignal(page);
  await net.install();
  const { token, orgId } = await loginAs(page, "organiser", ORG_A);
  const matchId = await newMatch(token, String(orgId));
  try {
    await open(page, `/matches/${matchId}/score`);
    await expect(key(page, "4")).toBeEnabled();
    net.drop();
    await key(page, "4").click();
    await key(page, "1").click();
    await expect(waitingChips(page)).toHaveCount(2);
    await page.locator('a[href="/home"]').first().click();
    await page.waitForURL(/\/home/);
    net.restore();
    await expect.poll(() => serverScore(token, matchId), { timeout: 20_000 }).toEqual({ runs: 5, balls: 2 });
  } finally {
    await client().mutation(api.matches.remove, { token, matchId });
  }
});
