import { expect, test } from "vitest";
import { api, community, newTest, person } from "./fixtures";
import { internal } from "../../convex/_generated/api";

async function setup() {
  const t = newTest();
  const admin = await person(t, "Admin");
  const member = await person(t, "Member");
  const orgId = await community(t, admin, [member]);
  return { t, admin, member, orgId };
}

test("rollover ends the running season and starts the next with no gap", async () => {
  const { t, admin, orgId } = await setup();
  await t.mutation(api.seasons.start, { token: admin.token, orgId });

  const { endedId, startedId } = await t.mutation(api.seasons.rollover, {
    token: admin.token,
    orgId,
  });

  const seasons = await t.run(async (ctx) => ({
    ended: await ctx.db.get(endedId),
    started: await ctx.db.get(startedId),
  }));
  expect(seasons.ended?.status).toBe("complete");
  expect(seasons.ended?.awardKinds).toBeDefined();
  expect(seasons.started?.status).toBe("active");
  expect(seasons.started?.name).toBe("Season-02");
  expect(seasons.started?.startedAt).toBe(seasons.ended?.endedAt);
});

test("rollover takes the next season's name, trimmed", async () => {
  const { t, admin, orgId } = await setup();
  await t.mutation(api.seasons.start, { token: admin.token, orgId });
  const { startedId } = await t.mutation(api.seasons.rollover, {
    token: admin.token,
    orgId,
    name: "  Summer   League ",
  });
  const started = await t.run((ctx) => ctx.db.get(startedId));
  expect(started?.name).toBe("Summer League");
});

test("a failed rollover leaves the old season running", async () => {
  const { t, admin, orgId } = await setup();
  const runningId = await t.mutation(api.seasons.start, { token: admin.token, orgId });
  await expect(
    t.mutation(api.seasons.rollover, {
      token: admin.token,
      orgId,
      name: "x".repeat(41),
    }),
  ).rejects.toThrow(/season name/);
  const running = await t.run((ctx) => ctx.db.get(runningId));
  expect(running?.status).toBe("active");
});

test("rollover needs a running season and an admin", async () => {
  const { t, admin, member, orgId } = await setup();
  await expect(
    t.mutation(api.seasons.rollover, { token: admin.token, orgId }),
  ).rejects.toThrow(/No season is running/);

  await t.mutation(api.seasons.start, { token: admin.token, orgId });
  await expect(
    t.mutation(api.seasons.rollover, { token: member.token, orgId }),
  ).rejects.toThrow();
});

test("moveBoundary moves both windows together and refuses to empty a season", async () => {
  const { t, admin, orgId } = await setup();
  const firstId = await t.mutation(api.seasons.start, { token: admin.token, orgId });
  const { startedId } = await t.mutation(api.seasons.rollover, { token: admin.token, orgId });
  const first = await t.run((ctx) => ctx.db.get(firstId));
  const at = first!.startedAt + 1;

  const dry = await t.mutation(internal.seasons.moveBoundary, { seasonId: startedId, at, dryRun: true });
  expect(dry.boundaryAfter).toBe(at);
  const unchanged = await t.run((ctx) => ctx.db.get(startedId));
  expect(unchanged?.startedAt).toBe(first!.endedAt);

  await t.mutation(internal.seasons.moveBoundary, { seasonId: startedId, at });
  const after = await t.run(async (ctx) => ({
    first: await ctx.db.get(firstId),
    second: await ctx.db.get(startedId),
  }));
  expect(after.first?.endedAt).toBe(at);
  expect(after.second?.startedAt).toBe(at);

  await expect(
    t.mutation(internal.seasons.moveBoundary, { seasonId: startedId, at: first!.startedAt }),
  ).rejects.toThrow(/Would empty/);
});
