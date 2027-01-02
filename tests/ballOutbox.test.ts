import { describe, expect, test } from "vitest";
import { predictCrease, type OutboxBallArgs, type ServerCrease } from "@/lib/ballOutbox";

const base: ServerCrease = {
  totalRuns: 10,
  wickets: 1,
  legalBalls: 8,
  ballsThisOver: 2,
  ballsPerOver: 6,
  strikerId: "A",
  nonStrikerId: "B",
};
const runs = (n: number): OutboxBallArgs => ({ runsBat: n, extrasRuns: 0 });

describe("outbox prediction", () => {
  test("no waiting balls: the server's crease, never waits", () => {
    expect(predictCrease({ ...base, strikerQuota: { faced: 9, cap: 9 } }, [])).toMatchObject({
      totalRuns: 10, strikerId: "A", mustWait: false,
    });
  });
  test("runs add up and an odd run swaps strike", () => {
    const p = predictCrease(base, [runs(1), runs(4)]);
    expect(p).toMatchObject({ totalRuns: 15, legalBalls: 10, strikerId: "B", nonStrikerId: "A", mustWait: false });
  });
  test("a wide's automatic run does not swap strike; a wide with one run does", () => {
    expect(predictCrease(base, [{ runsBat: 0, extrasType: "wide", extrasRuns: 1 }])).toMatchObject({ totalRuns: 11, legalBalls: 8, strikerId: "A" });
    expect(predictCrease(base, [{ runsBat: 0, extrasType: "wide", extrasRuns: 2 }])).toMatchObject({ strikerId: "B" });
  });
  test("the end of the over waits for a bowler and swaps ends", () => {
    const p = predictCrease(base, [runs(0), runs(0), runs(0), runs(0)]);
    expect(p).toMatchObject({ legalBalls: 12, strikerId: "B", mustWait: true });
  });
  test("a wicket waits for the next batter", () => {
    const p = predictCrease(base, [{ runsBat: 0, extrasRuns: 0, isWicket: true, wicketType: "bowled", playerOutId: "A" }]);
    expect(p).toMatchObject({ wickets: 2, mustWait: true });
  });
  test("reaching the target waits", () => {
    expect(predictCrease({ ...base, target: 14 }, [runs(4)]).mustWait).toBe(true);
    expect(predictCrease({ ...base, target: 20 }, [runs(4)]).mustWait).toBe(false);
  });
  test("a batter reaching their ball limit waits; one already at it is the server's call", () => {
    const q = { ...base, strikerQuota: { faced: 8, cap: 9 }, nonStrikerQuota: { faced: 2, cap: 9 } };
    expect(predictCrease(q, [runs(0)]).mustWait).toBe(true);
    expect(predictCrease({ ...q, strikerQuota: { faced: 3, cap: 9 } }, [runs(0)]).mustWait).toBe(false);
  });
  test("one batter at the crease: no swaps", () => {
    const p = predictCrease({ ...base, nonStrikerId: null }, [runs(1), runs(0), runs(0), runs(0)]);
    expect(p).toMatchObject({ strikerId: "A", nonStrikerId: null, mustWait: true });
  });
});

test("each batter is held to their own ball limit", () => {
  // Striker: a regular with 12; non-striker: a common player with 6, on 5.
  const q: ServerCrease = {
    ...base,
    strikerQuota: { faced: 2, cap: 12 },
    nonStrikerQuota: { faced: 5, cap: 6 },
  };
  expect(predictCrease(q, [runs(1)]).mustWait).toBe(false);
  expect(predictCrease(q, [runs(1), runs(0)]).mustWait).toBe(true);
});
