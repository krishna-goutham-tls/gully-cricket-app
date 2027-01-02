import { describe, expect, test } from "vitest";
import { api, community, newTest, person, type Person, type T } from "./fixtures";
import type { Id } from "../../convex/_generated/dataModel";

async function start() {
  const t = newTest();
  const people: Person[] = [];
  for (const n of ["Asha", "Ravi", "Teja", "Kiran", "Meera"]) people.push(await person(t, n));
  const [asha, ravi, teja, kiran, meera] = people;
  const orgId = await community(t, asha, people.slice(1));
  const token = asha.token;
  const { matchId } = await t.mutation(api.matches.create, {
    token,
    orgId,
    sideAPlayerIds: [asha.userId, ravi.userId, teja.userId],
    sideBPlayerIds: [kiran.userId, meera.userId],
    overs: 5,
    oversPerPlayer: 2,
  });
  await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
  await t.mutation(api.scoring.startInnings, {
    token,
    matchId,
    strikerId: asha.userId,
    nonStrikerId: ravi.userId,
    openingBowlerId: kiran.userId,
  });
  return { t, token, matchId };
}

const score = async (t: T, token: string, matchId: Id<"matches">) => {
  const s = await t.query(api.scoring.liveState, { token, matchId });
  return { runs: s!.live!.totalRuns, balls: s!.live!.legalBalls };
};

describe("the phone's outbox sends a ball again", () => {
  test("a ball sent twice with the same id counts once", async () => {
    const { t, token, matchId } = await start();
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 4, clientBallId: "phone-1" });
    const again = await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 4, clientBallId: "phone-1" });
    expect(again).toMatchObject({ duplicate: true });
    expect(await score(t, token, matchId)).toEqual({ runs: 4, balls: 1 });
  });

  test("balls in order from the outbox all count, and a repeat of the first changes nothing", async () => {
    const { t, token, matchId } = await start();
    for (const [i, r] of [1, 2, 0].entries()) {
      await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: r, clientBallId: `b${i}` });
    }
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1, clientBallId: "b0" });
    expect(await score(t, token, matchId)).toEqual({ runs: 3, balls: 3 });
  });

  test("balls without an id still record as before", async () => {
    const { t, token, matchId } = await start();
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    expect(await score(t, token, matchId)).toEqual({ runs: 2, balls: 2 });
  });
});

describe("a ball tapped against an older score", () => {
  test("follows the last ball: recorded; follows an older one: refused", async () => {
    const { t, token, matchId } = await start();
    const inningsId = await t.run(async (ctx) => (await ctx.db.query("innings").first())!._id);
    await t.mutation(api.scoring.recordBall, {
      token, matchId, runsBat: 1, clientBallId: "p1", afterBall: `start:${inningsId}`,
    });
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 2, clientBallId: "p2", afterBall: "p1" });
    // Another phone scores a ball; this phone's next ball was tapped after p2.
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 4 });
    await expect(
      t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 6, clientBallId: "p3", afterBall: "p2" }),
    ).rejects.toThrow(/score moved on/);
    expect(await score(t, token, matchId)).toEqual({ runs: 7, balls: 3 });
  });
});

describe("undo and a resent ball", () => {
  test("a ball taken back with undo stays taken back when a phone sends it again", async () => {
    const { t, token, matchId } = await start();
    const inningsId = await t.run(async (ctx) => (await ctx.db.query("innings").first())!._id);
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 4, clientBallId: "x", afterBall: `start:${inningsId}` });
    await t.mutation(api.scoring.undoLastBall, { token, matchId });
    const again = await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 4, clientBallId: "x", afterBall: `start:${inningsId}` });
    expect(again).toMatchObject({ duplicate: true, undone: true });
    expect(await score(t, token, matchId)).toEqual({ runs: 0, balls: 0 });
  });

  test("a refusal reaches the phone as a ConvexError with its reason", async () => {
    const { t, token, matchId } = await start();
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    const err = await t
      .mutation(api.scoring.recordBall, { token, matchId, runsBat: 2, clientBallId: "y", afterBall: "not-the-last" })
      .catch((e) => e);
    expect(err.data).toMatchObject({ kind: "refused", message: expect.stringMatching(/score moved on/) });
  });
});
