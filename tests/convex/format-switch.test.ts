import { afterEach, describe, expect, test, vi } from "vitest";
import { api, community, newTest, person, type Person, type T } from "./fixtures";
import type { Id } from "../../convex/_generated/dataModel";

async function setup(opts: { tests?: boolean } = {}) {
  const t = newTest();
  const people: Person[] = [];
  for (const n of ["Asha", "Ravi", "Teja", "Kiran", "Meera"]) {
    people.push(await person(t, n));
  }
  const orgId = await community(t, people[0], people.slice(1));
  if (opts.tests) {
    await t.run((ctx) => ctx.db.patch(orgId, { features: { testMatches: true } }));
  }
  return { t, people, orgId };
}

/** Asha, Ravi and Teja v Kiran and Meera; Asha and Ravi open, Kiran bowls. */
async function start(
  t: T,
  orgId: Id<"orgs">,
  people: Person[],
  rules: { format?: "limited" | "test"; overs?: number; durationMinutes?: number } = {},
) {
  const [asha, ravi, teja, kiran, meera] = people;
  const token = asha.token;
  const { matchId } = await t.mutation(api.matches.create, {
    token,
    orgId,
    sideAPlayerIds: [asha.userId, ravi.userId, teja.userId],
    sideBPlayerIds: [kiran.userId, meera.userId],
    overs: rules.overs ?? 5,
    oversPerPlayer: rules.format === "test" ? undefined : 2,
    format: rules.format,
    durationMinutes: rules.durationMinutes,
  });
  await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
  await t.mutation(api.scoring.startInnings, {
    token,
    matchId,
    strikerId: asha.userId,
    nonStrikerId: ravi.userId,
    openingBowlerId: kiran.userId,
  });
  return matchId;
}

const crease = async (t: T, token: string, matchId: Id<"matches">) => {
  const s = await t.query(api.scoring.liveState, { token, matchId });
  return [s!.live!.striker?.displayName, s!.live!.nonStriker?.displayName];
};

describe("change a batter before the first ball", () => {
  test("a new striker, a swap, a new non-striker; undo keeps them", async () => {
    const { t, people, orgId } = await setup();
    const [asha, ravi, teja] = people;
    const token = asha.token;
    const matchId = await start(t, orgId, people);

    await t.mutation(api.scoring.changeOpener, { token, matchId, slot: "striker", batsmanId: teja.userId });
    expect(await crease(t, token, matchId)).toEqual(["Teja", "Ravi"]);

    // The player at the other end: the two swap.
    await t.mutation(api.scoring.changeOpener, { token, matchId, slot: "striker", batsmanId: ravi.userId });
    expect(await crease(t, token, matchId)).toEqual(["Ravi", "Teja"]);
    await t.mutation(api.scoring.changeOpener, { token, matchId, slot: "non", batsmanId: ravi.userId });
    expect(await crease(t, token, matchId)).toEqual(["Teja", "Ravi"]);

    await t.mutation(api.scoring.changeOpener, { token, matchId, slot: "non", batsmanId: asha.userId });
    expect(await crease(t, token, matchId)).toEqual(["Teja", "Asha"]);

    // Undo rebuilds from the openers, so the change survives it.
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    expect(await crease(t, token, matchId)).toEqual(["Asha", "Teja"]);
    await t.mutation(api.scoring.undoLastBall, { token, matchId });
    expect(await crease(t, token, matchId)).toEqual(["Teja", "Asha"]);
    const inn = await t.run((ctx) => ctx.db.query("innings").collect());
    expect(inn[0].openerStrikerId).toBe(teja.userId);
    expect(inn[0].openerNonStrikerId).toBe(asha.userId);
  });

  test("not after a ball, or a retire, and never the bowler or the other team", async () => {
    const { t, people, orgId } = await setup();
    const [asha, ravi, teja, kiran] = people;
    const token = asha.token;
    const matchId = await start(t, orgId, people);

    await expect(
      t.mutation(api.scoring.changeOpener, { token, matchId, slot: "striker", batsmanId: kiran.userId }),
    ).rejects.toThrow(/batting team/);

    await t.mutation(api.scoring.retireBatsman, { token, matchId, batsmanId: asha.userId });
    await expect(
      t.mutation(api.scoring.changeOpener, { token, matchId, slot: "non", batsmanId: teja.userId }),
    ).rejects.toThrow(/before the first ball/);
    await t.mutation(api.scoring.undoLastBall, { token, matchId });

    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 0 });
    await expect(
      t.mutation(api.scoring.changeOpener, { token, matchId, slot: "striker", batsmanId: teja.userId }),
    ).rejects.toThrow(/before the first ball/);
    expect(await crease(t, token, matchId)).toEqual(["Asha", "Ravi"]);
    void ravi;
  });

  test("a common player bowling cannot be picked to bat", async () => {
    const { t, people, orgId } = await setup();
    const [asha, ravi, teja, kiran, meera] = people;
    const token = asha.token;
    const { matchId } = await t.mutation(api.matches.create, {
      token,
      orgId,
      // Teja plays for both sides.
      sideAPlayerIds: [asha.userId, ravi.userId, teja.userId],
      sideBPlayerIds: [kiran.userId, meera.userId, teja.userId],
      overs: 5,
    });
    await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
    await t.mutation(api.scoring.startInnings, {
      token,
      matchId,
      strikerId: asha.userId,
      nonStrikerId: ravi.userId,
      openingBowlerId: teja.userId,
    });
    await expect(
      t.mutation(api.scoring.changeOpener, { token, matchId, slot: "striker", batsmanId: teja.userId }),
    ).rejects.toThrow(/bowling/);
  });

  test("works in innings 2, and one batter at a time has no non-striker", async () => {
    const { t, people, orgId } = await setup();
    const [asha, ravi, teja, kiran, meera] = people;
    const token = asha.token;
    const { matchId } = await t.mutation(api.matches.create, {
      token,
      orgId,
      sideAPlayerIds: [asha.userId, ravi.userId, teja.userId],
      sideBPlayerIds: [kiran.userId, meera.userId],
      overs: 1,
      battingMode: "single",
    });
    await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
    await t.mutation(api.scoring.startInnings, {
      token, matchId, strikerId: asha.userId, openingBowlerId: kiran.userId,
    });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    await t.mutation(api.scoring.startInnings, {
      token, matchId, strikerId: kiran.userId, openingBowlerId: asha.userId,
    });
    await expect(
      t.mutation(api.scoring.changeOpener, { token, matchId, slot: "non", batsmanId: meera.userId }),
    ).rejects.toThrow(/no non-striker/);
    await t.mutation(api.scoring.changeOpener, { token, matchId, slot: "striker", batsmanId: meera.userId });
    expect(await crease(t, token, matchId)).toEqual(["Meera", undefined]);
  });
});

describe("switch format in the first innings", () => {
  test("ODI to Test: Test rules, a clock from when innings 1 started, the score kept", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const token = people[0].token;
    const matchId = await start(t, orgId, people);
    for (const r of [4, 1, 2]) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: r });

    await t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", overs: 100, durationMinutes: 60 });
    const match = await t.run((ctx) => ctx.db.get(matchId));
    const inn = await t.run((ctx) => ctx.db.query("innings").collect());
    expect(match!.ruleSnapshot).toEqual({
      format: "test",
      inningsPerSide: 2,
      maxOversInnings: 100,
      maxOversPerBowler: 100,
      ballsPerOver: 6,
      battingModeDefault: "double",
      lastBatsmanAlone: true,
    });
    expect(match!.clock!.durationMs).toBe(60 * 60000);
    expect(match!.clock!.dayCount).toBe(5);
    expect(match!.clock!.startedAt).toBe(inn[0]._creationTime);

    const s = await t.query(api.scoring.liveState, { token, matchId });
    expect(s!.live!.totalRuns).toBe(7);
    expect(s!.live!.oversText).toBe("0.3");
    expect(s!.ruleSnapshot.inningsPerSide).toBe(2);
    const balls = await t.run((ctx) => ctx.db.query("balls").collect());
    expect(balls).toHaveLength(3);
  });

  test("Test to ODI: overs above what is bowled, per-player caps, no clock", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const token = people[0].token;
    const matchId = await start(t, orgId, people, { format: "test", overs: 100, durationMinutes: 60 });
    // Two full overs and one ball: 2.1.
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 0 });
    await t.mutation(api.scoring.setBowler, { token, matchId, bowlerId: people[4].userId });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 0 });
    await t.mutation(api.scoring.setBowler, { token, matchId, bowlerId: people[3].userId });
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });

    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "limited", overs: 2, oversPerPlayer: 4 }),
    ).rejects.toThrow(/more than the 2 already bowled/);

    await t.mutation(api.scoring.switchFormat, { token, matchId, format: "limited", overs: 3, oversPerPlayer: 4 });
    const match = await t.run((ctx) => ctx.db.get(matchId));
    expect(match!.ruleSnapshot).toEqual({
      format: "limited",
      inningsPerSide: 1,
      maxOversInnings: 3,
      maxOversPerBowler: 4,
      maxBallsPerBatsman: 24,
      commonMaxBallsPerBatsman: 12,
      commonMaxOversPerBowler: 2,
      ballsPerOver: 6,
      battingModeDefault: "double",
      lastBatsmanAlone: true,
    });
    expect(match!.clock).toBeUndefined();
    const s = await t.query(api.scoring.liveState, { token, matchId });
    expect(s!.status).toBe("live");
    expect(s!.live!.oversText).toBe("2.1");
    expect(s!.clock).toBeNull();
  });

  test("an overs cap at exactly the overs bowled is refused (would end the innings)", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const token = people[0].token;
    const matchId = await start(t, orgId, people, { format: "test", overs: 100 });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 0 });
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "limited", overs: 1 }),
    ).rejects.toThrow(/more than the 1 already bowled/);
    await t.mutation(api.scoring.switchFormat, { token, matchId, format: "limited", overs: 2 });
    const s = await t.query(api.scoring.liveState, { token, matchId });
    expect(s!.status).toBe("live");
    expect(s!.ruleSnapshot.maxOversInnings).toBe(2);
  });

  test("only in innings 1", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const [asha, , , kiran, meera] = people;
    const token = asha.token;
    const matchId = await start(t, orgId, people, { overs: 1 });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    // Innings 1 is over (break): no switch.
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", durationMinutes: 60 }),
    ).rejects.toThrow(/first innings/);
    await t.mutation(api.scoring.startInnings, {
      token, matchId, strikerId: kiran.userId, nonStrikerId: meera.userId, openingBowlerId: asha.userId,
    });
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", durationMinutes: 60 }),
    ).rejects.toThrow(/first innings/);
  });

  test("before the first innings it only changes the rules; the clock starts with innings 1", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const [asha, ravi, , kiran] = people;
    const token = asha.token;
    const { matchId } = await t.mutation(api.matches.create, {
      token, orgId, overs: 5,
      sideAPlayerIds: [asha.userId, ravi.userId],
      sideBPlayerIds: [kiran.userId, people[4].userId],
    });
    await t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", overs: 50, durationMinutes: 45 });
    let match = await t.run((ctx) => ctx.db.get(matchId));
    expect(match!.ruleSnapshot.format).toBe("test");
    expect(match!.clock!.startedAt).toBeUndefined();
    await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
    await t.mutation(api.scoring.startInnings, {
      token, matchId, strikerId: asha.userId, nonStrikerId: ravi.userId, openingBowlerId: kiran.userId,
    });
    match = await t.run((ctx) => ctx.db.get(matchId));
    expect(match!.clock!.startedAt).toBeTypeOf("number");
  });

  test("refused for Individuals, for the same format, and for Test with Test matches off", async () => {
    const { t, people, orgId } = await setup();
    const token = people[0].token;
    const matchId = await start(t, orgId, people);
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "limited", overs: 6 }),
    ).rejects.toThrow(/already an ODI/);
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", durationMinutes: 60 }),
    ).rejects.toThrow(/switched off/);

    const { matchId: soloId } = await t.mutation(api.matches.create, {
      token, orgId, play: "individuals", overs: 1,
      sideAPlayerIds: people.slice(0, 3).map((p) => p.userId),
      sideBPlayerIds: [],
    });
    await t.mutation(api.scoring.startInnings, {
      token, matchId: soloId, strikerId: people[0].userId, openingBowlerId: people[1].userId,
    });
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId: soloId, format: "test", durationMinutes: 60 }),
    ).rejects.toThrow(/Individuals/);
  });
});

describe("last settings per format", () => {
  test("each format reads its own last friendly", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const token = people[0].token;
    const ids = people.map((p) => p.userId);
    await t.mutation(api.matches.create, {
      token, orgId, overs: 8, oversPerPlayer: 4,
      sideAPlayerIds: ids.slice(0, 2), sideBPlayerIds: ids.slice(2, 4),
    });
    await t.mutation(api.matches.create, {
      token, orgId, overs: 80, format: "test", durationMinutes: 75,
      sideAPlayerIds: ids.slice(0, 2), sideBPlayerIds: ids.slice(2, 4),
    });
    await t.mutation(api.matches.create, {
      token, orgId, overs: 1, play: "individuals", oversEach: 3,
      sideAPlayerIds: ids.slice(0, 3), sideBPlayerIds: [],
    });
    const last = await t.query(api.matches.lastSettings, { token, orgId });
    expect(last!.odi).toMatchObject({ overs: 8, oversPerPlayer: 4 });
    expect(last!.test).toMatchObject({ overs: 80, minutes: 75 });
    expect(last!.individuals).toMatchObject({ oversEach: 3 });
  });
});

describe("a switch never stops play at once", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("Test to ODI: overs each starts above what innings 1 already used", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const [asha, ravi, teja, kiran, meera] = people;
    const token = asha.token;
    // One batter at a time, so Asha faces every ball.
    const { matchId } = await t.mutation(api.matches.create, {
      token, orgId, format: "test", overs: 100, durationMinutes: 60, battingMode: "single",
      sideAPlayerIds: [asha.userId, ravi.userId, teja.userId],
      sideBPlayerIds: [kiran.userId, meera.userId],
    });
    await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
    await t.mutation(api.scoring.startInnings, {
      token, matchId, strikerId: asha.userId, openingBowlerId: kiran.userId,
    });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 0 });
    await t.mutation(api.scoring.setBowler, { token, matchId, bowlerId: meera.userId });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 0 });
    await t.mutation(api.scoring.setBowler, { token, matchId, bowlerId: kiran.userId });
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });

    // Asha has faced 13 and is still in: 2 each (12 balls) would stop her now,
    // and 3 is not even. The least is 4.
    const s = await t.query(api.scoring.liveState, { token, matchId });
    expect(s!.formatSwitch!.minOversPerPlayer).toBe(4);
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "limited", overs: 10, oversPerPlayer: 2 }),
    ).rejects.toThrow(/at least 4/);

    await t.mutation(api.scoring.switchFormat, { token, matchId, format: "limited", overs: 10 });
    const match = await t.run((ctx) => ctx.db.get(matchId));
    expect(match!.ruleSnapshot.maxBallsPerBatsman).toBe(24);
    expect(match!.ruleSnapshot.maxOversPerBowler).toBe(4);
    // She bats on, and Kiran (7 balls) is under his 4 overs.
    const after = await t.query(api.scoring.liveState, { token, matchId });
    expect(after!.live!.needRetire).toBe(false);
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 2 });
  });

  test("a common player's halves count: their balls need twice the overs each", async () => {
    const { t, people, orgId } = await setup({ tests: true });
    const [asha, ravi, teja, kiran, meera] = people;
    const token = asha.token;
    // Teja plays for both sides and bowls 7 balls: half caps, 3 balls a step.
    const { matchId } = await t.mutation(api.matches.create, {
      token, orgId, format: "test", overs: 100,
      sideAPlayerIds: [asha.userId, ravi.userId, teja.userId],
      sideBPlayerIds: [kiran.userId, meera.userId, teja.userId],
    });
    await t.mutation(api.scoring.setBattingFirst, { token, matchId, side: "A" });
    await t.mutation(api.scoring.startInnings, {
      token, matchId, strikerId: asha.userId, nonStrikerId: ravi.userId, openingBowlerId: teja.userId,
    });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    await t.mutation(api.scoring.setBowler, { token, matchId, bowlerId: kiran.userId });
    for (let i = 0; i < 6; i++) await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    await t.mutation(api.scoring.setBowler, { token, matchId, bowlerId: teja.userId });
    await t.mutation(api.scoring.recordBall, { token, matchId, runsBat: 1 });
    // Teja: 7 balls at 3 a step = 3, rounded up to even = 4.
    const s = await t.query(api.scoring.liveState, { token, matchId });
    expect(s!.formatSwitch!.minOversPerPlayer).toBe(4);
  });

  test("ODI to Test: the minutes must be more than the time already played", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date("2026-12-28T10:00:00Z").getTime();
    vi.setSystemTime(t0);
    const { t, people, orgId } = await setup({ tests: true });
    const token = people[0].token;
    const matchId = await start(t, orgId, people);
    const inn = await t.run((ctx) => ctx.db.query("innings").collect());
    const s = await t.query(api.scoring.liveState, { token, matchId });
    expect(s!.formatSwitch!.startedAt).toBe(inn[0]._creationTime);

    vi.setSystemTime(t0 + 71 * 60000);
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", durationMinutes: 60 }),
    ).rejects.toThrow(/more than the 70 already played/);
    // 75 leaves only 4 minutes — under one 5-minute step.
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", durationMinutes: 75 }),
    ).rejects.toThrow(/already played/);

    await t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", overs: 100, durationMinutes: 80 });
    const match = await t.run((ctx) => ctx.db.get(matchId));
    expect(match!.clock!.durationMs).toBe(80 * 60000);
    expect(match!.clock!.startedAt).toBe(inn[0]._creationTime);
  });

  test("past the longest Test, the switch is refused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date("2026-12-28T10:00:00Z").getTime();
    vi.setSystemTime(t0);
    const { t, people, orgId } = await setup({ tests: true });
    const token = people[0].token;
    const matchId = await start(t, orgId, people);
    vi.setSystemTime(t0 + 200 * 60000);
    await expect(
      t.mutation(api.scoring.switchFormat, { token, matchId, format: "test", durationMinutes: 180 }),
    ).rejects.toThrow(/already played/);
    const match = await t.run((ctx) => ctx.db.get(matchId));
    expect(match!.ruleSnapshot.format).toBe("limited");
  });
});
