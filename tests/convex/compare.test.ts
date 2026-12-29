import { describe, expect, test } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import {
  COMPARE_MIN_BALLS,
  compareVerdict,
} from "../../convex/lib/compare";
import { api, community, newTest, person, type Ball, type Person, type T } from "./fixtures";

describe("compareVerdict", () => {
  const enough = COMPARE_MIN_BALLS;

  test("one average 1.5 times the other owns", () => {
    const v = compareVerdict(
      { runs: 60, balls: enough, outs: 2 },
      { runs: 40, balls: enough, outs: 2 },
    );
    expect(v.kind).toBe("owns");
    expect(v.kind === "owns" && v.winner).toBe("a");
    expect(v.shareA).toBeCloseTo(0.6);
  });

  test("the other way round, B owns", () => {
    const v = compareVerdict(
      { runs: 10, balls: enough, outs: 2 },
      { runs: 45, balls: enough, outs: 3 },
    );
    expect(v.kind === "owns" && v.winner).toBe("b");
  });

  test("closer than 1.5 times is level", () => {
    const v = compareVerdict(
      { runs: 59, balls: enough, outs: 2 },
      { runs: 40, balls: enough, outs: 2 },
    );
    expect(v.kind).toBe("level");
  });

  test("fewer than the minimum balls either way gives no verdict", () => {
    const v = compareVerdict(
      { runs: 90, balls: enough, outs: 0 },
      { runs: 0, balls: enough - 1, outs: 3 },
    );
    expect(v).toEqual({ kind: "few", shareA: 0.5 });
  });

  test("no outs reads the runs as the average", () => {
    const v = compareVerdict(
      { runs: 40, balls: enough, outs: 0 },
      { runs: 50, balls: enough, outs: 2 },
    );
    // 40 against 25: A owns.
    expect(v.kind === "owns" && v.winner).toBe("a");
  });

  test("nothing scored either way is level, half each", () => {
    expect(
      compareVerdict(
        { runs: 0, balls: enough, outs: 0 },
        { runs: 0, balls: enough, outs: 0 },
      ),
    ).toEqual({ kind: "level", shareA: 0.5 });
  });
});

type Inn = { striker: Person; other: Person; bowler: Person; balls: Ball[] };

/** A 1-over match played to the end; dots fill each innings. */
async function play(t: T, scorer: Person, orgId: Id<"orgs">, a: Person[], b: Person[], innings: Inn[]) {
  const token = scorer.token;
  const made = await t.mutation(api.matches.create, {
    token,
    orgId,
    sideAPlayerIds: a.map((p) => p.userId),
    sideBPlayerIds: b.map((p) => p.userId),
    overs: 1,
  });
  const matchId = ((made as { matchId?: Id<"matches"> }).matchId ?? made) as Id<"matches">;
  await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
  const open = () =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query("innings")
          .withIndex("by_match", (q) => q.eq("matchId", matchId))
          .collect()
      ).some((r) => r.status === "in_progress"),
    );
  for (const inn of innings) {
    await t.mutation(api.scoring.startInnings, {
      token,
      matchId,
      strikerId: inn.striker.userId,
      nonStrikerId: inn.other.userId,
      openingBowlerId: inn.bowler.userId,
    });
    const bowl = (x: Ball) =>
      t.mutation(api.scoring.recordBall, { token, matchId, runsBat: x.runsBat ?? 0 });
    for (const x of inn.balls) await bowl(x);
    while (await open()) await bowl({ runsBat: 0 });
  }
  return matchId;
}

async function setup() {
  const t = newTest();
  const asha = await person(t, "Asha");
  const bala = await person(t, "Bala");
  const chitra = await person(t, "Chitra");
  const dev = await person(t, "Dev");
  const orgId = await community(t, asha, [bala, chitra, dev]);
  // Asha bats the over against Bala for 12; Bala bats the over against Asha for nothing.
  const match = () =>
    play(t, asha, orgId, [asha, chitra], [bala, dev], [
      { striker: asha, other: chitra, bowler: bala, balls: [4, 4, 4].map((runsBat) => ({ runsBat })) },
      { striker: bala, other: dev, bowler: asha, balls: [] },
    ]);
  return { t, asha, bala, orgId, match };
}

describe("stats.compare", () => {
  test("matches the profile's own numbers and its head-to-head rows", async () => {
    const { t, asha, bala, orgId, match } = await setup();
    await match();
    const args = { token: asha.token, orgId, userId: asha.userId, otherId: bala.userId };
    const c = (await t.query(api.stats.compare, args))!;
    const profile = (await t.query(api.stats.playerStats, {
      token: asha.token,
      orgId,
      userId: asha.userId,
    }))!;

    expect(c.a.matches).toBe(profile.matchesPlayed);
    expect(c.a.batting?.runs).toBe(profile.batting?.runs);
    expect(c.a.bowling?.wickets).toBe(profile.bowling?.wickets);
    expect(c.a.bowling?.economy).toBeCloseTo(profile.bowling!.economy);
    expect(c.a.catches).toBe(profile.fielding.catches);
    expect(c.a.drops).toBe(profile.fielding.drops);

    const vsBala = profile.vsBowlers.find((r) => r.userId === bala.userId)!;
    expect(c.aBats).toEqual({ runs: vsBala.runs, balls: vsBala.balls, outs: vsBala.outs });
    const balaVs = profile.vsBatters.find((r) => r.userId === bala.userId)!;
    expect(c.bBats).toEqual({ runs: balaVs.runs, balls: balaVs.balls, outs: balaVs.outs });
    expect(c.aBats).toEqual({ runs: 12, balls: 6, outs: 0 });
    // Never out: no side-by-side average, even though the profile shows runs.
    expect(c.a.batting?.average).toBeNull();

    // One over each way is not enough to call it.
    expect(c.verdict.kind).toBe("few");
    expect(c.met.find((m) => m.userId === String(bala.userId))?.balls).toBe(12);
  });

  test("five overs each way is enough: Asha owns Bala", async () => {
    const { t, asha, bala, orgId, match } = await setup();
    for (let i = 0; i < 5; i++) await match();
    const c = (await t.query(api.stats.compare, {
      token: asha.token,
      orgId,
      userId: asha.userId,
      otherId: bala.userId,
    }))!;
    expect(c.aBats.balls).toBe(30);
    expect(c.bBats.balls).toBe(30);
    expect(c.verdict).toMatchObject({ kind: "owns", winner: "a" });
  });

  test("the switch off returns nothing; on brings it back", async () => {
    const { t, asha, bala, orgId, match } = await setup();
    await match();
    const args = { token: asha.token, orgId, userId: asha.userId, otherId: bala.userId };
    await t.mutation(api.orgs.setFeature, { token: asha.token, orgId, key: "compare", on: false });
    expect(await t.query(api.stats.compare, args)).toBeNull();
    await t.mutation(api.orgs.setFeature, { token: asha.token, orgId, key: "compare", on: true });
    expect(await t.query(api.stats.compare, args)).not.toBeNull();
  });

  test("a season counts only its own matches", async () => {
    const { t, asha, bala, orgId, match } = await setup();
    const tick = () => new Promise((r) => setTimeout(r, 5));
    await match();
    // The first season takes the whole book, so the window under test is the second.
    await t.mutation(api.seasons.start, { token: asha.token, orgId });
    await t.mutation(api.seasons.end, { token: asha.token, orgId });
    await tick();
    const seasonId = await t.mutation(api.seasons.start, { token: asha.token, orgId });
    await tick();
    await match();
    await tick();
    const args = { token: asha.token, orgId, userId: asha.userId, otherId: bala.userId };
    const season = (await t.query(api.stats.compare, { ...args, seasonId }))!;
    const allTime = (await t.query(api.stats.compare, args))!;
    expect(season.a.matches).toBe(1);
    expect(season.aBats.balls).toBe(6);
    expect(allTime.a.matches).toBe(2);
    expect(allTime.aBats.balls).toBe(12);
  });

  test("a rate with nothing under it is null, not 0", async () => {
    const t = newTest();
    const asha = await person(t, "Asha");
    const bala = await person(t, "Bala");
    const chitra = await person(t, "Chitra");
    const dev = await person(t, "Dev");
    const orgId = await community(t, asha, [bala, chitra, dev], { [String(dev.userId)]: ["junior"] });
    // Asha bowls her whole over to Dev, a junior, so none of her balls count.
    await play(t, asha, orgId, [asha, chitra], [dev, bala], [
      { striker: asha, other: chitra, bowler: bala, balls: [] },
      { striker: dev, other: bala, bowler: asha, balls: [] },
    ]);
    const c = (await t.query(api.stats.compare, {
      token: asha.token,
      orgId,
      userId: asha.userId,
      otherId: bala.userId,
    }))!;
    expect(c.a.bowling).not.toBeNull();
    expect(c.a.bowling!.economy).toBeNull();
    // Bala never faced a ball: no strike rate and no average either.
    expect(c.b.batting).toBeNull();
    expect(c.b.bowling!.economy).not.toBeNull();
  });

  test("only players of the community, sandbox included", async () => {
    const { t, asha, bala, orgId, match } = await setup();
    await match();
    const outsider = await person(t, "Esha");
    await community(t, outsider, []);
    const ask = (o: Id<"orgs">, otherId: Id<"users">) =>
      t.query(api.stats.compare, { token: asha.token, orgId: o, userId: asha.userId, otherId });
    expect(await ask(orgId, outsider.userId)).toBeNull();
    expect(await ask(orgId, bala.userId)).not.toBeNull();

    const { orgId: sandbox } = await t.mutation(api.orgs.enterSandbox, { token: asha.token, orgId });
    expect(await ask(sandbox, bala.userId)).not.toBeNull();
    expect(await ask(sandbox, outsider.userId)).toBeNull();
    // Joined the real community after the sandbox copied its members.
    const late = await person(t, "Farah");
    await t.run((ctx) =>
      ctx.db.insert("orgMembers", {
        orgId,
        userId: late.userId,
        roles: ["player"],
        status: "active",
        requestedAt: Date.now(),
      } as never),
    );
    expect(await ask(sandbox, late.userId)).not.toBeNull();

    // A pending or rejected join request is not membership.
    for (const status of ["pending", "rejected"] as const) {
      const asked = await person(t, status === "pending" ? "Gita" : "Hari");
      await t.run((ctx) =>
        ctx.db.insert("orgMembers", {
          orgId,
          userId: asked.userId,
          roles: ["player"],
          status,
          requestedAt: Date.now(),
        } as never),
      );
      expect(await ask(orgId, asked.userId)).toBeNull();
    }
  });

  test("a player against themselves is nothing", async () => {
    const { t, asha, orgId } = await setup();
    expect(
      await t.query(api.stats.compare, {
        token: asha.token,
        orgId,
        userId: asha.userId,
        otherId: asha.userId,
      }),
    ).toBeNull();
  });
});
