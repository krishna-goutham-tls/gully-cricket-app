import { describe, expect, test } from "vitest";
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
