/**
 * The scorer's outbox: balls tapped on the pad that the server has not
 * confirmed yet.
 *
 * The pad used to lock after every ball until the server answered. On a weak
 * signal that froze the pad for seconds. Now a ball goes into this outbox,
 * shows straight away, and is sent one at a time, in order, while the
 * connection is up. The outbox is saved on the phone, so a reload or Android
 * closing the app loses nothing; each ball carries its own id, and the server
 * skips one it already has (`recordBall`, `clientBallId`).
 *
 * The pad waits only when the next tap needs a decision the server makes: a
 * wicket (who comes in), the end of an over (who bowls), the target reached,
 * or a batter at their ball limit. Every other ball never waits.
 *
 * No extra server calls: one call per ball, the same as before. No timers.
 */
import type { ExtrasType } from "@/convex/lib/scoring";
import { ballRuns, isExtraIllegal, shouldRotateStrike } from "@/convex/lib/scoring";

export type WicketKind =
  | "bowled"
  | "caught"
  | "lbw"
  | "runout"
  | "stumped"
  | "hitwicket"
  | "other";

/** What `recordBall` needs, minus the session token. */
export type OutboxBallArgs = {
  runsBat: number;
  extrasType?: ExtrasType;
  extrasRuns: number;
  isWicket?: boolean;
  wicketType?: WicketKind;
  playerOutId?: string;
  fielderId?: string;
};

export type OutboxBall = {
  /** Made on this phone; the server skips a ball it already has. */
  id: string;
  /** The ball this one follows: a server ball id, the previous waiting ball's id, or `start:<inningsId>`. */
  after: string;
  args: OutboxBallArgs;
  /** When it was tapped. */
  at: number;
};

export const OUTBOX_PREFIX = "gully:outbox:";
const key = (matchId: string) => `${OUTBOX_PREFIX}${matchId}`;

/** A ball left in the outbox longer than this is not sent again after a reload. */
export const OUTBOX_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function newBallId(): string {
  const c = globalThis.crypto;
  if (c && "randomUUID" in c) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadOutbox(matchId: string, now = Date.now()): OutboxBall[] {
  try {
    const raw = globalThis.localStorage?.getItem(key(matchId));
    if (!raw) return [];
    const list = JSON.parse(raw) as OutboxBall[];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (b) =>
        b &&
        typeof b.id === "string" &&
        typeof b.after === "string" &&
        b.args &&
        now - b.at < OUTBOX_MAX_AGE_MS,
    );
  } catch {
    return [];
  }
}

export function saveOutbox(matchId: string, list: OutboxBall[]) {
  try {
    if (list.length === 0) globalThis.localStorage?.removeItem(key(matchId));
    else globalThis.localStorage?.setItem(key(matchId), JSON.stringify(list));
  } catch {
    /* storage full or blocked: the in-memory outbox still sends */
  }
}

/** The chip a waiting ball shows in the over. */
export function chipOf(args: OutboxBallArgs) {
  return {
    runsBat: args.runsBat,
    extrasType: args.extrasType,
    extrasRuns: args.extrasRuns,
    isWicket: args.isWicket ?? false,
    isLegal: !isExtraIllegal(args.extrasType),
  };
}

export type ServerCrease = {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  ballsThisOver: number;
  ballsPerOver: number;
  target?: number | null;
  strikerId?: string | null;
  nonStrikerId?: string | null;
  strikerQuota?: { faced: number; cap: number } | null;
  nonStrikerQuota?: { faced: number; cap: number } | null;
};

export type Predicted = {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  strikerId: string | null;
  nonStrikerId: string | null;
  /** The next tap needs a decision only the server makes. */
  mustWait: boolean;
};

/**
 * The crease after the waiting balls, by the same strike rules the server
 * uses (`recomputeFromBalls`). Only for what the pad shows and whether it
 * must wait; the server stays the record.
 */
export function predictCrease(server: ServerCrease, waiting: OutboxBallArgs[]): Predicted {
  let totalRuns = server.totalRuns;
  let wickets = server.wickets;
  let legalBalls = server.legalBalls;
  let overBalls = server.ballsThisOver;
  let striker = server.strikerId ?? null;
  let non = server.nonStrikerId ?? null;
  const faced = new Map<string, number>();
  if (server.strikerId && server.strikerQuota) faced.set(server.strikerId, server.strikerQuota.faced);
  if (server.nonStrikerId && server.nonStrikerQuota) faced.set(server.nonStrikerId, server.nonStrikerQuota.faced);
  const cap = server.strikerQuota?.cap ?? server.nonStrikerQuota?.cap;
  let mustWait = false;

  for (const a of waiting) {
    const event = {
      isLegal: !isExtraIllegal(a.extrasType),
      runsBat: a.extrasType === "bye" || a.extrasType === "legbye" ? 0 : a.runsBat,
      extrasType: a.extrasType,
      extrasRuns: a.extrasRuns,
      isWicket: a.isWicket ?? false,
    };
    totalRuns += ballRuns(event);
    if (event.isWicket) {
      wickets += 1;
      mustWait = true;
    }
    if (event.isLegal && a.extrasType !== "noball" && striker && faced.has(striker)) {
      faced.set(striker, (faced.get(striker) ?? 0) + 1);
    }
    if (!event.isWicket && non && shouldRotateStrike(event)) [striker, non] = [non, striker];
    if (event.isLegal) {
      legalBalls += 1;
      overBalls += 1;
      if (overBalls >= server.ballsPerOver) {
        overBalls = 0;
        mustWait = true;
        if (non) [striker, non] = [non, striker];
      }
    }
  }

  if (server.target != null && totalRuns >= server.target) mustWait = true;
  // Only a limit the waiting balls reach: one the server already knows about
  // is its call (the spare-balls pot may still cover the batter).
  if (cap !== undefined) {
    const before = new Map<string, number>();
    if (server.strikerId && server.strikerQuota) before.set(server.strikerId, server.strikerQuota.faced);
    if (server.nonStrikerId && server.nonStrikerQuota) before.set(server.nonStrikerId, server.nonStrikerQuota.faced);
    faced.forEach((n, id) => {
      if (n >= cap && n > (before.get(id) ?? 0)) mustWait = true;
    });
  }
  if (waiting.length === 0) mustWait = false;
  return { totalRuns, wickets, legalBalls, strikerId: striker, nonStrikerId: non, mustWait };
}

/**
 * A refusal that means the crease moved on, so the balls behind this one were
 * tapped against a crease that never happened. Anything else (a lost session,
 * a server hiccup) keeps every ball and waits for the scorer to retry.
 */
export function isCreaseRefusal(message: string): boolean {
  return /score moved on|Pick a bowler|Pick the next batsman|Innings not in progress|No active innings|Match is not live|Batsmen not set|Bowler not set|retire them first|Player out must be|Fielder|Bye\/leg-bye|Byes\/leg-byes|Runs cannot|Runs off bat|Wide\/no-ball must|Wicket type required|Player out required/i.test(
    message,
  );
}
