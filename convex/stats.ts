import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  query,
  QueryCtx,
  MutationCtx,
} from "./_generated/server";
import { restampMatch } from "./lib/matchStats";
import {
  COUNTER_KEYS,
  ZERO,
  communityTotalsRow,
  moveMatchTotals,
  pickCounter,
  siteTotalsRow,
  totalsOfBalls,
  type Counter,
} from "./lib/totals";
import {
  climbOf,
  racesOf,
  rungsAround,
  type MilestoneKind,
} from "./lib/milestones";
import { homeGroundOf } from "./lib/grounds";
import { compareVerdict } from "./lib/compare";
import {
  emptyImpactTotals,
  impactBaseline,
  impactMinMatches,
  combinedImpact,
  impactKindOf,
  type ImpactBaseline,
  type ImpactKind,
  type ImpactTotals,
} from "./lib/impact";
import { Doc, Id } from "./_generated/dataModel";
import { requireOrgViewer } from "./lib/session";
import {
  DEFAULT_JUNIOR_BOARD_TITLE,
  featureOrg,
  isFeatureOn,
  orgFeatureOn,
} from "./lib/features";
import { legalBallToOverText } from "./lib/scoring";
import { captainTeamLabel } from "./lib/teams";
import { matchFormat } from "./schema";
import { isIndividuals, isIndividualsStamp } from "./lib/individuals";
import {
  basePoints,
  battingMilestoneBonus,
  bowlingHaulBonus,
  matchPoints,
} from "./lib/points";
import {
  asPct,
  careerContribution,
  matchContribution,
  matchResult,
  type Side,
} from "./lib/contribution";
import {
  isBoardRegular,
  tagsForUsers,
  type PlayerTag,
} from "./lib/playerLabel";
import {
  SHELF_KINDS,
  awardTone,
  awardsFromShelf,
  isShelfKind,
  type SeasonAward,
  type ShelfAward,
  type ShelfRow,
} from "./lib/awards";

type Format = "limited" | "test";
/**
 * The Leaders and profile filter. "limited" is teams limited overs only;
 * "individuals" is every individuals match (convex/lib/individuals.ts).
 * No filter = everything, individuals included (Krishna, 2026-11-14).
 */
type BoardFormat = Format | "individuals";
const boardFormat = v.union(matchFormat, v.literal("individuals"));

function kindOf(row: { format: Format; play?: "individuals" }): BoardFormat {
  return isIndividualsStamp(row) ? "individuals" : row.format;
}

/** Matches of each kind, for the filters that show only when two were played. */
function emptyFormats(): Record<BoardFormat, number> {
  return { test: 0, limited: 0, individuals: 0 };
}

type BatAgg = {
  userId: Id<"users">;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** Legal balls faced off which the bat scored nothing. */
  dots: number;
  /** Ones off the bat — the Nudger award's whole measure. */
  singles: number;
  innings: Set<string>;
  dismissals: number;
  /** Dismissed for 0; golden = dismissed off the first ball faced. */
  ducks: number;
  goldenDucks: number;
  /**
   * Ducks in an innings where they actually faced a ball. Separate from
   * `ducks` because that one counts the non-striker run out for 0 too, and
   * the shelf's Duck Collector is about failing with the bat, not standing
   * at the wrong end.
   */
  facedDucks: number;
  bestScore: number;
  scoreThisInnings: Map<string, number>;
  /** Balls faced per innings — lets a dismissal tell a golden duck apart. */
  ballsThisInnings: Map<string, number>;
  /** Feats: one over, one match, in a row. */
  bestOver: number;
  maxSixesMatch: number;
  dotRun: number;
  quotaHits: number;
  /** Every innings in match order — duck streaks and the slowest knock. */
  inningsSeq: Array<{
    runs: number;
    balls: number;
    outs: number;
    /** Every ball, juniors included. A duck and Slowest are facts of the innings. */
    realRuns: number;
    realBalls: number;
  }>;
};

type BowlAgg = {
  userId: Id<"users">;
  legalBalls: number;
  runs: number;
  /** Without balls bowled to juniors. Good records read these. */
  countedBalls: number;
  countedRuns: number;
  wickets: number;
  /** Legal balls that cost nothing at all — bat or extras. */
  dots: number;
  /** Illegal deliveries (wides + no-balls) and sixes conceded — roast fodder. */
  widesNoballs: number;
  sixesConceded: number;
  innings: Set<string>;
  perInnings: Map<string, { wickets: number; runs: number }>;
  /** Credited wickets per match (all innings pooled) — the haul bonus unit. */
  wicketsByMatch: Map<string, number>;
  bowled: number;
  caughtBowled: number;
  worstOver: number;
  wicketRun: number;
  /** Per batter: credited dismissals and sixes conceded. */
  vs: Map<string, { outs: number; sixes: number }>;
};

type RecordAgg = {
  userId: Id<"users">;
  wins: number;
  decided: number;
  playerPoints: number;
  teamPoints: number;
};

/**
 * Everything one player did in one match, split by innings so a Test reads
 * "34 & 12*" rather than a meaningless sum.
 */
type FocusMatch = {
  match: Doc<"matches">;
  bat: Map<string, { runs: number; balls: number; out: boolean }>;
  bowl: Map<string, { wickets: number; runs: number; legalBalls: number }>;
  /** The same match as the scorecard has it, for the log. `bat` and `bowl` are counted. */
  logBat: Array<{ runs: number; balls: number; out: boolean }>;
  logBowl: Array<{ wickets: number; runs: number; legalBalls: number }>;
  /** All-round base points this player made for each side, and the side totals. */
  work?: {
    pointsA: number;
    pointsB: number;
    teamA: number;
    teamB: number;
    sizeA: number;
    sizeB: number;
  };
};

/**
 * A running head-to-head. `at`/`seq` remember the most recent meeting, which
 * is what breaks a tie for nemesis — if two bowlers have you three times each,
 * the one who did it last week owns you.
 */
type Head2Head = {
  userId: Id<"users">;
  outs: number;
  runs: number;
  /** Of `balls`, the ones bowled by a junior. */
  juniorBalls: number;
  balls: number;
  fours: number;
  sixes: number;
  /** Legal balls in this match-up the bat got nothing off — for the dot%. */
  dots: number;
  types: Map<string, number>;
  at: number;
  seq: number;
};

type Focus = {
  perMatch: Map<string, FocusMatch>;
  /** How this player gets out, and how they take their wickets. */
  dismissalTypes: Map<string, number>;
  wicketTypes: Map<string, number>;
  /** Bowlers who have dismissed this player. */
  byBowler: Map<string, Head2Head>;
  /** Fielders who have caught, stumped or run this player out. */
  byFielder: Map<string, Head2Head>;
  /** Batters who have faced this player's bowling. */
  byBatter: Map<string, Head2Head>;
};

/**
 * What earns all-round points: runs, wickets and catches not against a
 * junior (convex/lib/points.ts `earnsPoints`), plus the milestone bonuses
 * those counted numbers reach. The real totals stay on BatAgg/BowlAgg.
 */
type PointsAgg = {
  runs: number;
  wickets: number;
  catches: number;
  bonus: number;
};

type OrgSnapshot = {
  points: Map<string, PointsAgg>;
  batting: Map<string, BatAgg>;
  bowling: Map<string, BowlAgg>;
  catches: Map<string, number>;
  drops: Map<string, number>;
  allRoundMatches: Map<string, Set<string>>;
  turnout: Map<string, number>;
  records: Map<string, RecordAgg>;
  reachedAt: Map<string, Map<string, number>>;
  focus: Focus;
  matchCount: number;
  /** Player of the Match count — ties share it, as on the hero page. */
  potm: Map<string, number>;
  /** Longest run of wins and of losses, among decided matches played. */
  streaks: Map<string, { win: number; lose: number; w: number; l: number }>;
  maxDropsMatch: Map<string, number>;
};

type Window = { afterTs?: number; beforeTs?: number };

/** One completed match's two sides, for the team-wins board. */
type TeamResult = {
  sideAName: string;
  sideBName: string;
  sideACaptainId?: Id<"users">;
  sideBCaptainId?: Id<"users">;
  winnerSide?: Side;
};

function emptyFocus(): Focus {
  return {
    perMatch: new Map(),
    dismissalTypes: new Map(),
    wicketTypes: new Map(),
    byBowler: new Map(),
    byFielder: new Map(),
    byBatter: new Map(),
  };
}

/** afterTs inclusive, beforeTs exclusive — the same rule the replay used. */
function inWindow(
  row: {
    date: number;
    format: Format;
    play?: "individuals";
    groundId?: Id<"grounds">;
  },
  opts: Window & { format?: BoardFormat; ground?: GroundFilter },
) {
  if (opts.afterTs !== undefined && row.date < opts.afterTs) return false;
  if (opts.beforeTs !== undefined && row.date >= opts.beforeTs) return false;
  if (opts.format !== undefined && kindOf(row) !== opts.format) return false;
  if (opts.ground !== undefined) {
    const at = row.groundId ?? opts.ground.homeId;
    if (String(at) !== String(opts.ground.groundId)) return false;
  }
  return true;
}

/**
 * One ground's slice of a board. A stamp with no ground was played before
 * grounds existed, at Home — so it counts for whichever ground is Home now.
 */
type GroundFilter = { groundId: Id<"grounds">; homeId?: Id<"grounds"> };

async function groundFilterFor(
  ctx: QueryCtx,
  orgId: Id<"orgs">,
  groundId: Id<"grounds"> | undefined,
): Promise<GroundFilter | undefined | null> {
  if (!groundId) return undefined;
  const ground = await ctx.db.get(groundId);
  if (!ground || String(ground.orgId) !== String(orgId)) return null;
  const home = await homeGroundOf(ctx, orgId);
  return { groundId, homeId: home?._id };
}

type StampSet = {
  matches: Doc<"matchStats">[];
  players: Doc<"playerMatchStats">[];
};

/**
 * Every stamp in a date window, read off the org+date indexes. This is the
 * whole read cost of a board: one row per match and one per player per
 * match, never a ball. Narrower windows (last week, a format) are filtered
 * from this in memory, so a caller asks once for its widest window.
 */
async function loadStampSet(
  ctx: QueryCtx | MutationCtx,
  orgId: Id<"orgs">,
  window: Window,
): Promise<StampSet> {
  const [lo, hi] = dateBounds(window);
  const [matches, players] = await Promise.all([
    ctx.db
      .query("matchStats")
      .withIndex("by_org_date", (q) =>
        q.eq("orgId", orgId).gte("date", lo).lt("date", hi),
      )
      .collect(),
    ctx.db
      .query("playerMatchStats")
      .withIndex("by_org_date", (q) =>
        q.eq("orgId", orgId).gte("date", lo).lt("date", hi),
      )
      .collect(),
  ]);
  return { matches, players };
}

/** An open window end becomes a bound no match date can reach. */
function dateBounds({ afterTs, beforeTs }: Window): [number, number] {
  return [afterTs ?? 0, beforeTs ?? Number.MAX_SAFE_INTEGER];
}

/**
 * The stamps summed back into per-player aggregates. Matches are folded in
 * match order, and inside a match each tally takes players in the order the
 * fold first met them, so boards that sort without a final tie-break list
 * ties the same way every time.
 */
function aggregateStamps(
  set: StampSet,
  opts: Window & { format?: BoardFormat; ground?: GroundFilter },
): OrgSnapshot {
  const snap: OrgSnapshot = {
    points: new Map(),
    batting: new Map(),
    bowling: new Map(),
    catches: new Map(),
    drops: new Map(),
    allRoundMatches: new Map(),
    turnout: new Map(),
    records: new Map(),
    reachedAt: new Map(),
    focus: emptyFocus(),
    matchCount: set.matches.filter((m) => inWindow(m, opts)).length,
    potm: new Map(),
    streaks: new Map(),
    maxDropsMatch: new Map(),
  };

  const byMatch = new Map<string, Doc<"playerMatchStats">[]>();
  for (const row of set.players) {
    if (!inWindow(row, opts)) continue;
    const key = String(row.matchId);
    const list = byMatch.get(key);
    if (list) list.push(row);
    else byMatch.set(key, [row]);
  }
  const groups = Array.from(byMatch.values()).sort(
    (a, b) => a[0].matchOrder - b[0].matchOrder,
  );

  const inOrder = (
    rows: Doc<"playerMatchStats">[],
    key: keyof Doc<"playerMatchStats">["order"],
  ) =>
    rows
      .filter((r) => r.order[key] !== undefined)
      .sort((a, b) => (a.order[key] ?? 0) - (b.order[key] ?? 0));

  for (const rows of groups) {
    const matchKey = String(rows[0].matchId);

    for (const r of inOrder(rows, "turnout")) {
      const key = String(r.userId);
      snap.turnout.set(key, (snap.turnout.get(key) ?? 0) + 1);
      if (!r.work) continue;
      let rec = snap.records.get(key);
      if (!rec) {
        rec = {
          userId: r.userId,
          wins: 0,
          decided: 0,
          playerPoints: 0,
          teamPoints: 0,
        };
        snap.records.set(key, rec);
      }
      const w = r.work;
      const st = snap.streaks.get(key) ?? { win: 0, lose: 0, w: 0, l: 0 };
      snap.streaks.set(key, st);
      if (r.winnerSide) {
        rec.decided += 1;
        const res = matchResult({ ...w, winnerSide: r.winnerSide });
        if (res === "won") {
          rec.wins += 1;
          st.w += 1;
          st.l = 0;
        } else if (res === "lost") {
          st.l += 1;
          st.w = 0;
        }
        st.win = Math.max(st.win, st.w);
        st.lose = Math.max(st.lose, st.l);
      } else {
        // A tie or no result ends both runs.
        st.w = 0;
        st.l = 0;
      }
      if (w.onA && w.onB) {
        rec.playerPoints += w.pointsA + w.pointsB;
        rec.teamPoints += w.teamA + w.teamB;
      } else if (w.onA) {
        rec.playerPoints += w.pointsA;
        rec.teamPoints += w.teamA;
      } else if (w.onB) {
        rec.playerPoints += w.pointsB;
        rec.teamPoints += w.teamB;
      }
    }

    for (const r of inOrder(rows, "bat")) {
      const s = r.bat;
      if (!s) continue;
      const key = String(r.userId);
      let agg = snap.batting.get(key);
      if (!agg) {
        agg = {
          userId: r.userId,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          dots: 0,
          singles: 0,
          innings: new Set(),
          dismissals: 0,
          ducks: 0,
          goldenDucks: 0,
          facedDucks: 0,
          bestScore: 0,
          scoreThisInnings: new Map(),
          ballsThisInnings: new Map(),
          bestOver: 0,
          maxSixesMatch: 0,
          dotRun: 0,
          quotaHits: 0,
          inningsSeq: [],
        };
        snap.batting.set(key, agg);
      }
      agg.bestOver = Math.max(agg.bestOver, s.bestOver ?? 0);
      agg.maxSixesMatch = Math.max(agg.maxSixesMatch, s.sixes);
      agg.dotRun = Math.max(agg.dotRun, s.dotRun ?? 0);
      agg.quotaHits += s.quotaHits ?? 0;
      agg.runs += s.runs;
      agg.balls += s.balls;
      agg.fours += s.fours;
      agg.sixes += s.sixes;
      agg.dots += s.dots;
      agg.singles += s.singles;
      agg.dismissals += s.dismissals;
      agg.ducks += s.ducks;
      agg.goldenDucks += s.goldenDucks;
      agg.facedDucks += s.facedDucks;
      for (const inn of s.innings) {
        const innKey = String(inn.inningsId);
        agg.inningsSeq.push({
          runs: inn.runs,
          balls: inn.balls,
          outs: inn.outs,
          realRuns: inn.realRuns ?? inn.runs,
          realBalls: inn.realBalls ?? inn.balls,
        });
        // An innings only off juniors is real for the log and the streaks. It
        // does not count toward the innings on a board or a career line.
        const onlyOffJuniors =
          inn.runs === 0 &&
          inn.balls === 0 &&
          inn.outs === 0 &&
          ((inn.realRuns ?? 0) > 0 || (inn.realBalls ?? 0) > 0);
        if (onlyOffJuniors) continue;
        agg.innings.add(innKey);
        agg.scoreThisInnings.set(innKey, inn.runs);
        agg.ballsThisInnings.set(innKey, inn.balls);
        if (inn.runs > agg.bestScore) agg.bestScore = inn.runs;
      }
    }

    for (const r of inOrder(rows, "bowl")) {
      const s = r.bowl;
      if (!s) continue;
      const key = String(r.userId);
      let agg = snap.bowling.get(key);
      if (!agg) {
        agg = {
          userId: r.userId,
          legalBalls: 0,
          runs: 0,
          countedBalls: 0,
          countedRuns: 0,
          wickets: 0,
          dots: 0,
          widesNoballs: 0,
          sixesConceded: 0,
          innings: new Set(),
          perInnings: new Map(),
          wicketsByMatch: new Map(),
          bowled: 0,
          caughtBowled: 0,
          worstOver: 0,
          wicketRun: 0,
          vs: new Map(),
        };
        snap.bowling.set(key, agg);
      }
      agg.bowled += s.bowled ?? 0;
      agg.caughtBowled += s.caughtBowled ?? 0;
      agg.worstOver = Math.max(agg.worstOver, s.worstOver ?? 0);
      agg.wicketRun = Math.max(agg.wicketRun, s.wicketRun ?? 0);
      for (const v of s.vs ?? []) {
        const vk = String(v.userId);
        const cur = agg.vs.get(vk) ?? { outs: 0, sixes: 0 };
        cur.outs += v.outs;
        cur.sixes += v.sixes;
        agg.vs.set(vk, cur);
      }
      agg.legalBalls += s.legalBalls;
      agg.runs += s.runs;
      agg.countedBalls += s.counted?.legalBalls ?? s.legalBalls;
      agg.countedRuns += s.counted?.runs ?? s.runs;
      agg.wickets += s.wickets;
      agg.dots += s.dots;
      agg.widesNoballs += s.widesNoballs;
      agg.sixesConceded += s.sixesConceded;
      for (const inn of s.innings) {
        const innKey = String(inn.inningsId);
        agg.innings.add(innKey);
        agg.perInnings.set(innKey, {
          wickets: inn.wickets,
          runs: inn.countedRuns ?? inn.runs,
        });
      }
      if (s.wickets > 0) agg.wicketsByMatch.set(matchKey, s.wickets);
    }

    for (const r of inOrder(rows, "catch")) {
      const key = String(r.userId);
      snap.catches.set(key, (snap.catches.get(key) ?? 0) + r.catches);
    }
    for (const r of inOrder(rows, "drop")) {
      const key = String(r.userId);
      snap.drops.set(key, (snap.drops.get(key) ?? 0) + r.drops);
      if (r.drops > (snap.maxDropsMatch.get(key) ?? 0))
        snap.maxDropsMatch.set(key, r.drops);
    }

    // Player of the Match: the same points the story and hero pages rank by.
    let bestPts = 0;
    let potmKeys: string[] = [];
    for (const r of rows) {
      const p = matchPoints(r);
      if (p > bestPts) {
        bestPts = p;
        potmKeys = [String(r.userId)];
      } else if (p === bestPts && p > 0) {
        potmKeys.push(String(r.userId));
      }
    }
    for (const k of potmKeys) snap.potm.set(k, (snap.potm.get(k) ?? 0) + 1);

    for (const r of rows) {
      const key = String(r.userId);
      addPoints(snap.points, r);
      if (r.contributed) {
        let set = snap.allRoundMatches.get(key);
        if (!set) {
          set = new Set();
          snap.allRoundMatches.set(key, set);
        }
        set.add(matchKey);
      }
      if (r.reached.length === 0) continue;
      let at = snap.reachedAt.get(key);
      if (!at) {
        at = new Map();
        snap.reachedAt.set(key, at);
      }
      for (const { k, at: when } of r.reached) {
        const seen = at.get(k);
        if (seen === undefined || when > seen) at.set(k, when);
      }
    }
  }

  // Someone who only batted off juniors has no counted batting. Their rows stay
  // on the stamp for the log, and they stay off the batting boards.
  for (const [key, agg] of Array.from(snap.batting)) {
    if (agg.innings.size === 0) snap.batting.delete(key);
  }

  return snap;
}

/**
 * One stamp's counted points into the running total. A row stamped before
 * the junior rule has no `pts`; it counts its real numbers, as it did then.
 * Batting bonuses per innings, the haul bonus per match.
 */
function addPoints(
  points: Map<string, PointsAgg>,
  r: Doc<"playerMatchStats">,
) {
  const runs = r.pts?.runs ?? r.bat?.runs ?? 0;
  const wickets = r.pts?.wickets ?? r.bowl?.wickets ?? 0;
  const catches = r.pts?.catches ?? r.catches;
  const innings = r.pts?.innings ?? r.bat?.innings ?? [];
  let bonus = bowlingHaulBonus(wickets);
  for (const inn of innings) bonus += battingMilestoneBonus(inn.runs);
  if (runs === 0 && wickets === 0 && catches === 0 && bonus === 0) return;
  const key = String(r.userId);
  const agg = points.get(key) ?? { runs: 0, wickets: 0, catches: 0, bonus: 0 };
  agg.runs += runs;
  agg.wickets += wickets;
  agg.catches += catches;
  agg.bonus += bonus;
  points.set(key, agg);
}

/**
 * One stamp as the match card reads it, for the profile log: every ball,
 * juniors included. Old rows have no real fields and read as they did.
 */
function scorecardRows(r: Doc<"playerMatchStats">) {
  const logBat = (r.bat?.innings ?? []).map((i) => ({
    runs: i.realRuns ?? i.runs,
    balls: i.realBalls ?? i.balls,
    out: i.outs > 0,
  }));
  const logBowl = (r.bowl?.innings ?? []).map((i) => ({
    wickets: i.realWickets ?? i.wickets,
    runs: i.runs,
    legalBalls: i.legalBalls,
  }));
  return { logBat, logBowl };
}

/**
 * One player's match-by-match log and head-to-heads, from their own stamps.
 * The only per-match reads here are that player's: their match-ups rows and
 * the match docs their log prints.
 */
async function stampFocus(
  ctx: QueryCtx | MutationCtx,
  set: StampSet,
  orgId: Id<"orgs">,
  userId: Id<"users">,
  opts: Window & { format?: BoardFormat },
): Promise<Focus> {
  const focus = emptyFocus();
  const key = String(userId);
  const own = set.players
    .filter((r) => String(r.userId) === key && inWindow(r, opts))
    .sort((a, b) => a.matchOrder - b.matchOrder);

  for (const r of own) {
    // The log holds every match they were named in, plus any they batted or
    // bowled in without being named — the replay's exact rule.
    if (!r.named && !r.bat && !r.bowl) continue;
    const match = await ctx.db.get(r.matchId);
    if (!match) continue;
    focus.perMatch.set(String(r.matchId), {
      match,
      bat: new Map(
        (r.bat?.innings ?? []).map((i) => [
          String(i.inningsId),
          { runs: i.runs, balls: i.balls, out: i.outs > 0 },
        ]),
      ),
      bowl: new Map(
        (r.bowl?.innings ?? []).map((i) => [
          String(i.inningsId),
          { wickets: i.wickets, runs: i.runs, legalBalls: i.legalBalls },
        ]),
      ),
      ...scorecardRows(r),
      work: r.work
        ? {
            pointsA: r.work.pointsA,
            pointsB: r.work.pointsB,
            teamA: r.work.teamA,
            teamB: r.work.teamB,
            sizeA: r.work.sizeA,
            sizeB: r.work.sizeB,
          }
        : undefined,
    });
  }

  const [lo, hi] = dateBounds(opts);
  const matchups = (
    await ctx.db
      .query("playerMatchups")
      .withIndex("by_org_user_date", (q) =>
        q
          .eq("orgId", orgId)
          .eq("userId", userId)
          .gte("date", lo)
          .lt("date", hi),
      )
      .collect()
  )
    .filter((r) => inWindow(r, opts))
    .sort((a, b) => a.matchOrder - b.matchOrder);

  const addCounts = (
    m: Map<string, number>,
    counts: Array<{ type: string; count: number }>,
  ) => {
    for (const c of counts) m.set(c.type, (m.get(c.type) ?? 0) + c.count);
  };
  const merge = (
    m: Map<string, Head2Head>,
    rows: Doc<"playerMatchups">["byBowler"],
    at: number,
  ) => {
    for (const s of rows) {
      const k = String(s.userId);
      let e = m.get(k);
      if (!e) {
        e = {
          userId: s.userId,
          outs: 0,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          dots: 0,
          juniorBalls: 0,
          types: new Map(),
          at: 0,
          seq: 0,
        };
        m.set(k, e);
      }
      e.outs += s.outs;
      e.runs += s.runs;
      e.balls += s.balls;
      e.fours += s.fours;
      e.sixes += s.sixes;
      e.dots += s.dots;
      e.juniorBalls += s.juniorBalls ?? 0;
      addCounts(e.types, s.types);
      if (at > e.at || (at === e.at && s.seq > e.seq)) {
        e.at = at;
        e.seq = s.seq;
      }
    }
  };
  for (const r of matchups) {
    addCounts(focus.dismissalTypes, r.dismissalTypes);
    addCounts(focus.wicketTypes, r.wicketTypes);
    merge(focus.byBowler, r.byBowler, r.date);
    merge(focus.byFielder, r.byFielder, r.date);
    merge(focus.byBatter, r.byBatter, r.date);
  }
  return focus;
}

/**
 * Most wins by a team. Sides are free text on each match, so a team is its
 * display label — the stored name, or "Team {captain}" where the side kept
 * the "Team A"/"Team B" default — grouped trimmed and case-insensitive. The
 * label shown is the one from the latest match.
 */
async function buildTeamRows(
  ctx: QueryCtx | MutationCtx,
  results: TeamResult[],
) {
  const captainIds = new Set<string>();
  for (const r of results) {
    if (r.sideACaptainId) captainIds.add(String(r.sideACaptainId));
    if (r.sideBCaptainId) captainIds.add(String(r.sideBCaptainId));
  }
  const names = await resolveNames(ctx, captainIds);
  const teams = new Map<string, { name: string; wins: number; played: number }>();
  for (const r of results) {
    for (const s of ["A", "B"] as const) {
      const captain = s === "A" ? r.sideACaptainId : r.sideBCaptainId;
      const name = captainTeamLabel(
        (s === "A" ? r.sideAName : r.sideBName).trim(),
        captain ? names.get(String(captain)) : undefined,
      );
      const key = name.trim().toLowerCase();
      if (!key) continue;
      const row = teams.get(key) ?? { name, wins: 0, played: 0 };
      row.name = name;
      row.played += 1;
      if (r.winnerSide === s) row.wins += 1;
      teams.set(key, row);
    }
  }
  return Array.from(teams.values()).sort(
    (a, b) =>
      b.wins - a.wins || a.played - b.played || a.name.localeCompare(b.name),
  );
}

function bestFigures(agg: BowlAgg): { wickets: number; runs: number } | null {
  let best: { wickets: number; runs: number } | null = null;
  for (const per of Array.from(agg.perInnings.values())) {
    if (
      !best ||
      per.wickets > best.wickets ||
      (per.wickets === best.wickets && per.runs < best.runs)
    ) {
      best = { wickets: per.wickets, runs: per.runs };
    }
  }
  return best;
}

/**
 * Gully cricket: nobody disappears from their own leaderboard. Qualification
 * only sorts thin samples below real ones — a single-over cameo can't leapfrog
 * a season's bowling on economy.
 */
const MIN_BALLS_FACED = 6;
const MIN_LEGAL_BALLS_BOWLED = 6;

/**
 * Ranked rows, built once. The profile reports "#3 of 14 by runs" against the
 * exact ordering the Leaders tab shows, so the two screens can never disagree
 * about where somebody stands.
 */
/** An innings needs this many balls before it can be the slowest. */
const SLOWEST_MIN_BALLS = 6;

/** Longest run of ducks, and the lowest-strike-rate knock, in match order. */
function battingStreaks(seq: BatAgg["inningsSeq"]) {
  let duckStreak = 0;
  let run = 0;
  let slowest: { runs: number; balls: number } | null = null;
  for (const inn of seq) {
    if (inn.outs > 0 && inn.realRuns === 0) {
      run += 1;
      duckStreak = Math.max(duckStreak, run);
    } else {
      run = 0;
    }
    if (inn.realBalls < SLOWEST_MIN_BALLS) continue;
    const pace = inn.realRuns / inn.realBalls;
    if (
      !slowest ||
      pace < slowest.runs / slowest.balls ||
      (pace === slowest.runs / slowest.balls && inn.realBalls > slowest.balls)
    ) {
      slowest = { runs: inn.realRuns, balls: inn.realBalls };
    }
  }
  return { duckStreak, slowest };
}

/**
 * Each innings in one bucket: 30s are 30 to 49, 50s 50 to 69, 70s 70 to 99,
 * then 100s. Krishna asked for 70s on 2026-10-24, so a 50 here stops at 69.
 */
function scoreCounts(scores: Iterable<{ runs: number }>) {
  let thirties = 0;
  let fifties = 0;
  let seventies = 0;
  let hundreds = 0;
  for (const { runs } of Array.from(scores)) {
    if (runs >= 100) hundreds += 1;
    else if (runs >= 70) seventies += 1;
    else if (runs >= 50) fifties += 1;
    else if (runs >= 30) thirties += 1;
  }
  return { thirties, fifties, seventies, hundreds };
}

/** Three or four wickets in an innings is a 3-for; five or more a 5-for. */
function haulCounts(spells: Iterable<{ wickets: number }>) {
  let threeFors = 0;
  let fiveFors = 0;
  for (const { wickets } of Array.from(spells)) {
    if (wickets >= 5) fiveFors += 1;
    else if (wickets >= 3) threeFors += 1;
  }
  return { threeFors, fiveFors };
}

function buildBattingRows(
  batting: Map<string, BatAgg>,
  names: Map<string, string>,
) {
  return Array.from(batting.values())
    .map((agg) => ({
      ...battingStreaks(agg.inningsSeq),
      ...scoreCounts(agg.inningsSeq),
      singles: agg.singles,
      bestOver: agg.bestOver,
      maxSixesMatch: agg.maxSixesMatch,
      dotRun: agg.dotRun,
      quotaHits: agg.quotaHits,
      userId: agg.userId,
      displayName: names.get(String(agg.userId)) ?? "Player",
      runs: agg.runs,
      innings: agg.innings.size,
      balls: agg.balls,
      fours: agg.fours,
      sixes: agg.sixes,
      dots: agg.dots,
      ducks: agg.ducks,
      goldenDucks: agg.goldenDucks,
      notOuts: Math.max(0, agg.innings.size - agg.dismissals),
      bestScore: agg.bestScore,
      strikeRate: agg.balls > 0 ? (agg.runs / agg.balls) * 100 : 0,
      average: agg.dismissals > 0 ? agg.runs / agg.dismissals : agg.runs,
      qualified: agg.balls >= MIN_BALLS_FACED,
    }))
    .sort(
      (a, b) =>
        Number(b.qualified) - Number(a.qualified) ||
        b.runs - a.runs ||
        b.strikeRate - a.strikeRate,
    );
}

function buildBowlingRows(
  bowling: Map<string, BowlAgg>,
  names: Map<string, string>,
  reachedAt?: Map<string, Map<string, number>>,
) {
  return Array.from(bowling.values())
    .map((agg) => {
      const best = bestFigures(agg);
      return {
        userId: agg.userId,
        displayName: names.get(String(agg.userId)) ?? "Player",
        wickets: agg.wickets,
        oversText: legalBallToOverText(agg.legalBalls, 6),
        runs: agg.runs,
        dots: agg.dots,
        widesNoballs: agg.widesNoballs,
        sixesConceded: agg.sixesConceded,
        innings: agg.innings.size,
        economy: agg.legalBalls > 0 ? agg.runs / (agg.legalBalls / 6) : 0,
        // Good records read these, so bowling at juniors cannot improve them.
        countedEconomy:
          agg.countedBalls > 0 ? agg.countedRuns / (agg.countedBalls / 6) : 0,
        countedBalls: agg.countedBalls,
        countedRuns: agg.countedRuns,
        countedOversText: legalBallToOverText(agg.countedBalls, 6),
        // When the counted economy last moved, for the tie-break on a screen.
        economyAt: Math.max(
          reachedAt?.get(String(agg.userId))?.get("bowl.runs") ?? 0,
          reachedAt?.get(String(agg.userId))?.get("bowl.legalBalls") ?? 0,
        ),
        best: best ? `${best.wickets}/${best.runs}` : "\u2014",
        ...haulCounts(agg.perInnings.values()),
        legalBalls: agg.legalBalls,
        bowled: agg.bowled,
        caughtBowled: agg.caughtBowled,
        worstOver: agg.worstOver,
        wicketRun: agg.wicketRun,
        qualified: agg.legalBalls >= MIN_LEGAL_BALLS_BOWLED,
      };
    })
    .sort(
      (a, b) =>
        Number(b.qualified) - Number(a.qualified) ||
        b.wickets - a.wickets ||
        a.countedEconomy - b.countedEconomy,
    );
}

/**
 * Who turns up, most first. Its own board rather than a column on the
 * all-round rows because those are filtered to `points > 0` — the player who
 * was picked and did nothing is dropped there, and they are precisely the
 * player a turnout board exists to show.
 *
 * Sorted descending (most regular first) on purpose. The "who's irregular"
 * joke reads from the bottom of this list, but a board that *ranks* people by
 * absence would be a standing shaming surface; the roast belongs on the
 * records page, where it's one name and a punchline.
 */
/** Enough decided matches that a 100% off one game cannot sit on top. */
const RECORD_MIN_DECIDED = 3;

function buildRecordRows(
  records: Map<string, RecordAgg>,
  names: Map<string, string>,
) {
  return Array.from(records.values())
    .map((agg) => {
      const winPct = agg.decided > 0 ? (agg.wins / agg.decided) * 100 : 0;
      const contributionPct =
        agg.teamPoints > 0 ? (agg.playerPoints / agg.teamPoints) * 100 : 0;
      return {
        userId: agg.userId,
        displayName: names.get(String(agg.userId)) ?? "Player",
        wins: agg.wins,
        decided: agg.decided,
        winPct,
        contributionPct,
        qualifiedWin: agg.decided >= RECORD_MIN_DECIDED,
        qualifiedContrib: agg.teamPoints > 0 && agg.decided >= RECORD_MIN_DECIDED,
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function buildTurnoutRows(
  turnout: Map<string, number>,
  names: Map<string, string>,
) {
  return Array.from(turnout.entries())
    .map(([key, matches]) => ({
      userId: key as Id<"users">,
      displayName: names.get(key) ?? "Player",
      matches,
      // Turnout has no minimum sample to clear — being named in one match is
      // already the whole measure.
      qualified: true,
    }))
    .sort(
      (a, b) =>
        b.matches - a.matches || a.displayName.localeCompare(b.displayName),
    );
}

/**
 * Butterfingers material: dropped catches, most first. Its own board, same
 * shape as turnout — drop keys are not guaranteed to be a subset of batting,
 * bowling or catches (a fielder who only ever drops one still has to name),
 * so it needs its own name-resolution reach exactly like turnout does.
 */
function buildDropsRows(drops: Map<string, number>, names: Map<string, string>) {
  return Array.from(drops.entries())
    .map(([key, count]) => ({
      userId: key as Id<"users">,
      displayName: names.get(key) ?? "Player",
      drops: count,
    }))
    .sort(
      (a, b) => b.drops - a.drops || a.displayName.localeCompare(b.displayName),
    );
}

/**
 * All-round points: base (runs + 20/wicket + 8/catch) plus the milestone
 * bonuses from convex/lib/points.ts, all on the counted numbers — nothing
 * against a junior (`PointsAgg`). Must stay identical to `potmPoints` in
 * convex/story.ts (Player-of-the-Match) — the two are not allowed to drift.
 * `runs`, `wickets` and `catches` on the row stay the real totals.
 */
function buildAllRoundRows(
  points: Map<string, PointsAgg>,
  batting: Map<string, BatAgg>,
  bowling: Map<string, BowlAgg>,
  catches: Map<string, number>,
  allRoundMatches: Map<string, Set<string>>,
  names: Map<string, string>,
) {
  const keys = new Set<string>([
    ...Array.from(batting.keys()),
    ...Array.from(bowling.keys()),
    ...Array.from(catches.keys()),
  ]);
  return Array.from(keys)
    .map((key) => {
      const runs = batting.get(key)?.runs ?? 0;
      const wickets = bowling.get(key)?.wickets ?? 0;
      const catchCount = catches.get(key) ?? 0;
      const pts = points.get(key);
      return {
        // A fielding-only all-rounder (a catch, nothing else) has no batting
        // or bowling agg to pull userId from, so fall back to the map key —
        // it's the stringified userId itself.
        userId: (batting.get(key)?.userId ??
          bowling.get(key)?.userId ??
          (key as Id<"users">)) as Id<"users">,
        displayName: names.get(key) ?? "Player",
        points: pts
          ? basePoints(pts.runs, pts.wickets, pts.catches) + pts.bonus
          : 0,
        runs,
        wickets,
        catches: catchCount,
        matches: allRoundMatches.get(key)?.size ?? 0,
      };
    })
    .filter((r) => r.points > 0)
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.runs - a.runs ||
        a.displayName.localeCompare(b.displayName),
    );
}

/**
 * Nemesis: the best of `score` among already-eligible opponents, ties going to
 * whoever met them most recently — a rivalry is about who has the upper hand
 * *now*, which is the tie-break rule for every nemesis on the page.
 */
function pickH2H(
  entries: Head2Head[],
  score: (e: Head2Head) => number,
  better: (a: number, b: number) => boolean = (a, b) => a > b,
): Head2Head | null {
  let best: Head2Head | null = null;
  for (const e of entries) {
    if (
      !best ||
      better(score(e), score(best)) ||
      (score(e) === score(best) &&
        (e.at > best.at || (e.at === best.at && e.seq > best.seq)))
    ) {
      best = e;
    }
  }
  return best;
}

/** Two dismissals to own a batter; an over faced to have taken a bowler on. */
const NEMESIS_MIN_OUTS = 2;
const NEMESIS_MIN_BALLS = 6;

async function resolveNames(ctx: QueryCtx, keys: Iterable<string>) {
  const names = new Map<string, string>();
  await Promise.all(
    Array.from(keys).map(async (key) => {
      const u = await ctx.db.get(key as Id<"users">);
      if (u && "displayName" in u) names.set(key, u.displayName as string);
    }),
  );
  return names;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** A head-to-head needs this many before it is a record, not a coincidence. */
const PAIR_MIN = 2;

/**
 * Records that are not one player's running total: Player of the Match,
 * streaks, one bad day in the field, and bowler-v-batter pairs. Same
 * population as the boards — regulars only unless the caller asks for all,
 * and a pair needs both ends to qualify.
 */
function buildFeats(
  snap: OrgSnapshot,
  names: Map<string, string>,
  tags: Map<string, PlayerTag[]>,
  includeExtras: boolean,
) {
  const ok = (key: string) =>
    includeExtras || isBoardRegular(tags.get(key) ?? []);
  const name = (key: string) => names.get(key) ?? "Player";
  const potm = Array.from(snap.potm.entries())
    .filter(([k]) => ok(k))
    .map(([k, count]) => ({
      userId: k as Id<"users">,
      displayName: name(k),
      count,
    }));
  const streaks = Array.from(snap.streaks.entries())
    .filter(([k]) => ok(k))
    .map(([k, st]) => ({
      userId: k as Id<"users">,
      displayName: name(k),
      win: st.win,
      lose: st.lose,
    }));
  const dropsMatch = Array.from(snap.maxDropsMatch.entries())
    .filter(([k]) => ok(k))
    .map(([k, drops]) => ({
      userId: k as Id<"users">,
      displayName: name(k),
      drops,
    }));
  const pairs: Array<{
    bowlerId: Id<"users">;
    bowlerName: string;
    batterId: Id<"users">;
    batterName: string;
    outs: number;
    sixes: number;
  }> = [];
  for (const [bk, agg] of Array.from(snap.bowling.entries())) {
    if (!ok(bk)) continue;
    for (const [tk, v] of Array.from(agg.vs.entries())) {
      if (!ok(tk)) continue;
      if (v.outs < PAIR_MIN && v.sixes < PAIR_MIN) continue;
      pairs.push({
        bowlerId: bk as Id<"users">,
        bowlerName: name(bk),
        batterId: tk as Id<"users">,
        batterName: name(tk),
        outs: v.outs,
        sixes: v.sixes,
      });
    }
  }
  return { potm, streaks, dropsMatch, pairs };
}

/**
 * Stamps each current row with where it sat a week ago, so the board can draw
 * a ↑/↓ against a name. A row is only "ranked" if it clears the qualification
 * bar (all-round rows carry no bar, so they always count) — matching exactly
 * what the reader sees numbered on screen, so the arrow can't point at a rank
 * the list never showed. `prevRank` is null for anyone who wasn't ranked a
 * week ago: a genuinely new face on the board.
 */
function withMovement<T extends { userId: Id<"users">; qualified?: boolean }>(
  current: T[],
  previous: T[],
): Array<T & { prevRank: number | null }> {
  const prevRankByUser = new Map<string, number>();
  let rank = 0;
  for (const r of previous) {
    if ((r.qualified ?? true) === false) continue;
    rank += 1;
    prevRankByUser.set(String(r.userId), rank);
  }
  return current.map((r) => ({
    ...r,
    prevRank: prevRankByUser.get(String(r.userId)) ?? null,
  }));
}

function stampTags<T extends { userId: Id<"users"> }>(
  rows: T[],
  tags: Map<string, PlayerTag[]>,
): Array<T & { playerTags: PlayerTag[] }> {
  return rows.map((r) => ({
    ...r,
    playerTags: tags.get(String(r.userId)) ?? [],
  }));
}

function boardFilter<T extends { playerTags: PlayerTag[] }>(
  rows: T[],
  includeVisitorsAndJuniors: boolean,
) {
  if (includeVisitorsAndJuniors) return rows;
  return rows.filter((r) => isBoardRegular(r.playerTags));
}

/**
 * Turnout and the reached-at marks, stamped onto whatever board row is being
 * ranked. Only the award tie-break ladder reads these — the Leaders payload
 * builds its own rows and never sees them.
 */
function stampContender<T extends { userId: Id<"users"> }>(
  rows: T[],
  turnout: Map<string, number>,
  reachedAt: Map<string, Map<string, number>>,
): Array<T & { turnoutMatches: number; at: Map<string, number> }> {
  return rows.map((r) => ({
    ...r,
    turnoutMatches: turnout.get(String(r.userId)) ?? 0,
    at: reachedAt.get(String(r.userId)) ?? new Map<string, number>(),
  }));
}

export async function loadRegularsBoard(
  ctx: QueryCtx | MutationCtx,
  orgId: Id<"orgs">,
  window: Window = {},
) {
  const snap = aggregateStamps(await loadStampSet(ctx, orgId, window), window);
  // Drops and turnout reach players who never batted, bowled or held a catch —
  // the Butterfingers roast and the roast floor both need those names.
  const keys = [
    ...Array.from(snap.batting.keys()),
    ...Array.from(snap.bowling.keys()),
    ...Array.from(snap.catches.keys()),
    ...Array.from(snap.drops.keys()),
    ...Array.from(snap.turnout.keys()),
  ];
  const names = await resolveNames(ctx, keys);
  const tags = await tagsForUsers(ctx, orgId, keys);

  // One row per regular who turned out at all, carrying every counter the
  // shelf ranks on. Built here rather than on the three boards because a
  // player who only ever dropped a catch belongs on the shelf and on none
  // of them.
  const shelf: ShelfRow[] = Array.from(new Set(keys))
    .filter((key) => isBoardRegular(tags.get(key) ?? []))
    .map((key) => {
      const bat = snap.batting.get(key);
      const bowl = snap.bowling.get(key);
      return {
        userId: (bat?.userId ?? bowl?.userId ?? key) as Id<"users">,
        displayName: names.get(key) ?? "Player",
        turnoutMatches: snap.turnout.get(key) ?? 0,
        at: snap.reachedAt.get(key) ?? new Map<string, number>(),
        runs: bat?.runs ?? 0,
        fours: bat?.fours ?? 0,
        sixes: bat?.sixes ?? 0,
        ballsFaced: bat?.balls ?? 0,
        singles: bat?.singles ?? 0,
        dotsFaced: bat?.dots ?? 0,
        ducks: bat?.facedDucks ?? 0,
        wickets: bowl?.wickets ?? 0,
        legalBallsBowled: bowl?.countedBalls ?? 0,
        dotsConceded: bowl?.dots ?? 0,
        catches: snap.catches.get(key) ?? 0,
        drops: snap.drops.get(key) ?? 0,
      };
    });

  return {
    matchCount: snap.matchCount,
    allRound: stampContender(
      boardFilter(
        stampTags(
          buildAllRoundRows(
            snap.points,
            snap.batting,
            snap.bowling,
            snap.catches,
            snap.allRoundMatches,
            names,
          ),
          tags,
        ),
        false,
      ),
      snap.turnout,
      snap.reachedAt,
    ),
    batting: stampContender(
      boardFilter(stampTags(buildBattingRows(snap.batting, names), tags), false),
      snap.turnout,
      snap.reachedAt,
    ),
    bowling: stampContender(
      boardFilter(
        stampTags(buildBowlingRows(snap.bowling, names, snap.reachedAt), tags),
        false,
      ),
      snap.turnout,
      snap.reachedAt,
    ),
    shelf,
  };
}

type LeaderboardArgs = {
  orgId: Id<"orgs">;
  includeVisitorsAndJuniors?: boolean;
  seasonId?: Id<"seasons">;
  format?: BoardFormat;
  /** One ground only. */
  groundId?: Id<"grounds">;
};

async function leaderboardFor(
  ctx: QueryCtx,
  args: LeaderboardArgs,
  now: number,
) {
  // Unset reads the community's "Show visitors on Leaders". Ranking callers
  // (auto-form teams, the Players list, season caps) pass it.
  const includeExtras =
    args.includeVisitorsAndJuniors ??
    (await orgFeatureOn(ctx, args.orgId, "visitorsOnLeaders"));
  let afterTs: number | undefined;
  let beforeTs: number | undefined;
  let prevAfterTs: number | undefined;
  let prevBeforeTs: number | undefined = now - WEEK_MS;

  if (args.seasonId) {
    const season = await ctx.db.get(args.seasonId);
    if (!season || String(season.orgId) !== String(args.orgId)) return null;
    afterTs = season.startedAt;
    // Completed seasons freeze at endedAt; active ones use now.
    const windowEnd = Math.min(now, season.endedAt ?? now);
    beforeTs = windowEnd;
    prevAfterTs = season.startedAt;
    // Weekly lookback clipped into the season. If this is before startedAt
    // the previous snapshot is empty and baselineMatches is 0.
    prevBeforeTs = windowEnd - WEEK_MS;
  }

  const ground = await groundFilterFor(ctx, args.orgId, args.groundId);
  if (ground === null) return null;

  const currentWindow = { afterTs, beforeTs, format: args.format, ground };
  const previousWindow = {
    afterTs: prevAfterTs,
    beforeTs: prevBeforeTs,
    format: args.format,
    ground,
  };
  // One read for both snapshots: last week's window always sits inside
  // this one (same start, earlier end), so it is a filter, not a rescan.
  const set = await loadStampSet(ctx, args.orgId, { afterTs, beforeTs });
  const current = aggregateStamps(set, currentWindow);
  const previous = aggregateStamps(set, previousWindow);
  // Individuals have no teams, so they never reach the team-wins board.
  const teamResults = set.matches
    .filter((m) => !isIndividualsStamp(m) && inWindow(m, currentWindow))
    .sort((a, b) => a.matchOrder - b.matchOrder);

  // One name map for both snapshots — a week-ago player is always a subset of
  // today's, so today's keys cover everyone either snapshot can name.
  const keys = [
    ...Array.from(current.batting.keys()),
    ...Array.from(current.bowling.keys()),
    ...Array.from(current.catches.keys()),
    // Turnout reaches players who never touched the ball, so its keys are
    // not a subset of the three above — without this they'd render "Player".
    ...Array.from(current.turnout.keys()),
    // Same trap for drops: a fielder can put one down without ever batting,
    // bowling or holding a catch that innings.
    ...Array.from(current.drops.keys()),
    ...Array.from(current.records.keys()),
  ];
  const names = await resolveNames(ctx, keys);
  const tags = await tagsForUsers(ctx, args.orgId, keys);

  const rows = (snap: typeof current) => ({
    allRound: boardFilter(
      stampTags(
        buildAllRoundRows(
          snap.points,
          snap.batting,
          snap.bowling,
          snap.catches,
          snap.allRoundMatches,
          names,
        ),
        tags,
      ),
      includeExtras,
    ),
    batting: boardFilter(
      stampTags(buildBattingRows(snap.batting, names), tags),
      includeExtras,
    ),
    bowling: boardFilter(
      stampTags(buildBowlingRows(snap.bowling, names, snap.reachedAt), tags),
      includeExtras,
    ),
    turnout: boardFilter(
      stampTags(buildTurnoutRows(snap.turnout, names), tags),
      includeExtras,
    ),
    drops: boardFilter(
      stampTags(buildDropsRows(snap.drops, names), tags),
      includeExtras,
    ),
    records: boardFilter(
      stampTags(buildRecordRows(snap.records, names), tags),
      includeExtras,
    ),
  });
  const cur = rows(current);
  const prev = rows(previous);
  const feats = buildFeats(current, names, tags, includeExtras);

  const seen = new Set(keys);
  let excludedCount = 0;
  for (const key of Array.from(seen)) {
    if (!isBoardRegular(tags.get(key) ?? [])) excludedCount += 1;
  }

  // Matches per format in this time window, across every ground. Leaders
  // shows its Test/ODI filter only when both formats were played.
  const formats = emptyFormats();
  for (const m of set.matches) {
    if (inWindow(m, { afterTs, beforeTs })) formats[kindOf(m)] += 1;
  }

  return {
    matchCount: current.matchCount,
    formats,
    excludedCount,
    includeVisitorsAndJuniors: includeExtras,
    // The reader only trusts movement once there's a past to move from —
    // with no baseline every name would flag "new", which is just noise.
    weekly: {
      baselineMatches: previous.matchCount,
      newMatches: current.matchCount - previous.matchCount,
    },
    allRound: withMovement(cur.allRound, prev.allRound),
    batting: withMovement(cur.batting, prev.batting),
    bowling: withMovement(cur.bowling, prev.bowling),
    turnout: withMovement(cur.turnout, prev.turnout),
    // No weekly movement — drops back only the Butterfingers roast tile,
    // which is all-time, not a ranked board with its own ↑/↓ arrows.
    drops: cur.drops,
    records: cur.records,
    feats,
    // Not a player board: no tags, no arrows. Records reads the top row.
    teams: await buildTeamRows(ctx, teamResults),
  };
}

const boardArgs = {
  orgId: v.id("orgs"),
  /**
   * Unset follows the community's "Show visitors on Leaders" (Leaders and
   * Records). Pass true for auto-form teams and the Players list, false for
   * season caps, so those do not move with the setting.
   */
  includeVisitorsAndJuniors: v.optional(v.boolean()),
  seasonId: v.optional(v.id("seasons")),
  /** Tests, teams limited or individuals only. Omit for the mixed board (the default). */
  format: v.optional(boardFormat),
};

const leaderboardArgs = {
  ...boardArgs,
  /** One ground's matches. Unset stamps count as the Home ground. */
  groundId: v.optional(v.id("grounds")),
};

export const leaderboard = query({
  args: { token: v.optional(v.string()), ...leaderboardArgs },
  handler: async (ctx, { token, ...args }) => {
    try {
      await requireOrgViewer(ctx, token, args.orgId);
    } catch {
      return null;
    }
    return leaderboardFor(ctx, args, Date.now());
  },
});

/**
 * Impact players: value per match against the window's average player
 * (`lib/impact.ts`). Season or all time, every format and ground — the board
 * is meant to settle "who adds the most", so it carries no slices. Null when
 * the community has switched Impact players off.
 */
export async function impactBoardFor(
  ctx: QueryCtx,
  args: { orgId: Id<"orgs">; seasonId?: Id<"seasons"> },
  now: number,
) {
  if (!(await orgFeatureOn(ctx, args.orgId, "impactPlayers"))) return null;
  let window: Window = {};
  if (args.seasonId) {
    const season = await ctx.db.get(args.seasonId);
    if (!season || String(season.orgId) !== String(args.orgId)) return null;
    window = {
      afterTs: season.startedAt,
      beforeTs: Math.min(now, season.endedAt ?? now),
    };
  }
  const set = await loadStampSet(ctx, args.orgId, window);
  const matchCount = set.matches.filter((m) => inWindow(m, window)).length;

  // Each player's totals per kind of play (`lib/impact.ts`), so each kind is
  // measured against its own average player.
  const kindOfMatch = new Map<string, ImpactKind>();
  for (const m of set.matches) kindOfMatch.set(String(m.matchId), impactKindOf(m));
  const byKind = new Map<ImpactKind, Map<string, ImpactTotals>>();
  const keySet = new Set<string>();
  for (const r of set.players) {
    if (!inWindow(r, window)) continue;
    const key = String(r.userId);
    keySet.add(key);
    const kind = kindOfMatch.get(String(r.matchId)) ?? "teams";
    let totals = byKind.get(kind);
    if (!totals) {
      totals = new Map();
      byKind.set(kind, totals);
    }
    let t = totals.get(key);
    if (!t) {
      t = emptyImpactTotals();
      totals.set(key, t);
    }
    if (r.named) t.matches += 1;
    if (r.bat) {
      t.runs += r.bat.runs;
      t.ballsFaced += r.bat.balls;
      t.outs += r.bat.dismissals;
      // An innings only off juniors counted nothing, so it is not an innings here.
      t.innings += r.bat.innings.filter(
        (i) => i.runs > 0 || i.balls > 0 || i.outs > 0,
      ).length;
    }
    if (r.bowl) {
      t.legalBalls += r.bowl.counted?.legalBalls ?? r.bowl.legalBalls;
      t.runsGiven += r.bowl.counted?.runs ?? r.bowl.runs;
    }
    // A row stamped before the junior rule has no `pts`: real numbers, as then.
    t.wickets += r.pts?.wickets ?? r.bowl?.wickets ?? 0;
    t.catches += r.pts?.catches ?? r.catches;
    t.drops += r.drops;
  }

  // The average is everyone's balls, visitors included: they bowled and
  // faced those balls against the regulars being ranked. One per kind.
  const bases = new Map<ImpactKind, ImpactBaseline>();
  for (const [kind, totals] of Array.from(byKind.entries())) {
    bases.set(kind, impactBaseline(totals.values()));
  }
  // The how-it-works sheet shows the kind most played in the window.
  let shown: ImpactKind = "teams";
  let shownMatches = -1;
  for (const kind of Array.from(byKind.keys())) {
    const n = set.matches.filter(
      (m) => inWindow(m, window) && impactKindOf(m) === kind,
    ).length;
    if (n > shownMatches) {
      shown = kind;
      shownMatches = n;
    }
  }
  const base = bases.get(shown) ?? impactBaseline([]);
  const minMatches = impactMinMatches(matchCount);
  const includeExtras = await orgFeatureOn(ctx, args.orgId, "visitorsOnLeaders");
  const keys = Array.from(keySet);
  const [names, tags] = await Promise.all([
    resolveNames(ctx, keys),
    tagsForUsers(ctx, args.orgId, keys),
  ]);

  const rows = keys
    .map((key) => {
      const parts = Array.from(byKind.entries()).flatMap(([kind, totals]) => {
        const t = totals.get(key);
        return t ? [{ totals: t, base: bases.get(kind)! }] : [];
      });
      const { matches, ...score } = combinedImpact(parts);
      return {
        userId: key as Id<"users">,
        displayName: names.get(key) ?? "Player",
        playerTags: tags.get(key) ?? [],
        matches,
        qualified: matches >= minMatches,
        ...score,
      };
    })
    .filter((r) => r.matches > 0)
    .filter((r) => includeExtras || isBoardRegular(r.playerTags))
    .sort(
      (a, b) =>
        Number(b.qualified) - Number(a.qualified) ||
        (a.qualified ? b.total - a.total : b.matches - a.matches) ||
        a.displayName.localeCompare(b.displayName),
    );

  return {
    matchCount,
    minMatches,
    /** SR and economy of the average player, for the how-it-works sheet. */
    strikeRate: base.runsPerBall * 100,
    economy: base.givenPerBall * 6,
    /** What a wicket and a catch are worth on this board, in runs. */
    wicketValue: base.wicketValue,
    catchValue: base.catchValue,
    includeVisitorsAndJuniors: includeExtras,
    rows,
  };
}

const impactArgs = {
  token: v.optional(v.string()),
  orgId: v.id("orgs"),
  seasonId: v.optional(v.id("seasons")),
};

async function impactHandler(
  ctx: QueryCtx,
  {
    token,
    ...args
  }: { token?: string; orgId: Id<"orgs">; seasonId?: Id<"seasons"> },
) {
  try {
    await requireOrgViewer(ctx, token, args.orgId);
  } catch {
    return null;
  }
  return impactBoardFor(ctx, args, Date.now());
}

export const impact = query({ args: impactArgs, handler: impactHandler });

/**
 * The 2026-11-09 build called this board `mvp`. Kept for one release so an
 * app still on that build keeps working until it reloads. Remove after.
 */
export const mvp = query({ args: impactArgs, handler: impactHandler });

/**
 * True when a junior played on the other side. A common player is on both
 * sides, so everyone else in that match is on the other side from them.
 */
function facedJunior(match: Doc<"matches">, userId: Id<"users">) {
  const self = String(userId);
  const juniors = new Set((match.juniorIds ?? []).map(String));
  const onA = match.sideAPlayerIds.some((id) => String(id) === self);
  const onB = match.sideBPlayerIds.some((id) => String(id) === self);
  const others = [
    ...(onB ? match.sideAPlayerIds : []),
    ...(onA ? match.sideBPlayerIds : []),
  ];
  return others.some((id) => String(id) !== self && juniors.has(String(id)));
}

/**
 * The Roast's junior board: runs, wickets and catches a player took off
 * juniors, ranked by the base points those would have earned. Each stamp holds
 * them in `offJuniors`. Milestone bonuses stay out. Nothing here feeds any
 * other board.
 */
export const juniorBoard = query({
  args: {
    token: v.optional(v.string()),
    orgId: v.id("orgs"),
    seasonId: v.optional(v.id("seasons")),
    groundId: v.optional(v.id("grounds")),
  },
  handler: async (ctx, { token, orgId, seasonId, groundId }) => {
    try {
      await requireOrgViewer(ctx, token, orgId);
    } catch {
      return null;
    }
    const org = await ctx.db.get(orgId);
    if (!org) return null;
    const switches = await featureOrg(ctx, org);
    if (
      !isFeatureOn(switches, "roast") ||
      !isFeatureOn(switches, "juniorBoard") ||
      !isFeatureOn(switches, "juniorRule")
    )
      return null;

    let window: Window = {};
    if (seasonId) {
      const season = await seasonWindow(ctx, orgId, seasonId);
      if (!season) return null;
      window = season;
    }
    const ground = await groundFilterFor(ctx, orgId, groundId);
    if (ground === null) return null;

    const { players } = await loadStampSet(ctx, orgId, window);
    const stamps = players.filter((r) => inWindow(r, { ...window, ground }));
    const matchIds = Array.from(new Set(stamps.map((r) => r.matchId)));
    const matchDocs = await Promise.all(matchIds.map((id) => ctx.db.get(id)));
    const matches = new Map(matchIds.map((id, i) => [id, matchDocs[i]]));

    const totals = new Map<
      string,
      {
        userId: Id<"users">;
        matches: number;
        runs: number;
        wickets: number;
        catches: number;
      }
    >();
    for (const r of stamps) {
      const { runs, wickets, catches } = r.offJuniors ?? {
        runs: 0,
        wickets: 0,
        catches: 0,
      };
      const tookFromJunior = runs > 0 || wickets > 0 || catches > 0;
      const played = r.named || Boolean(r.bat) || Boolean(r.bowl);
      const match = matches.get(r.matchId);
      if (
        !tookFromJunior &&
        !(played && match && facedJunior(match, r.userId))
      ) {
        continue;
      }
      const key = String(r.userId);
      const total = totals.get(key) ?? {
        userId: r.userId,
        matches: 0,
        runs: 0,
        wickets: 0,
        catches: 0,
      };
      total.matches += 1;
      total.runs += runs;
      total.wickets += wickets;
      total.catches += catches;
      totals.set(key, total);
    }

    const tags = await tagsForUsers(ctx, orgId, totals.keys());
    const onBoard = Array.from(totals).filter(
      ([key, t]) =>
        isBoardRegular(tags.get(key) ?? []) &&
        (t.runs > 0 || t.wickets > 0 || t.catches > 0),
    );
    const names = await resolveNames(
      ctx,
      onBoard.map(([key]) => key),
    );
    const rows = onBoard
      .map(([key, t]) => ({
        ...t,
        displayName: names.get(key) ?? "Player",
        pointsOffJuniors: basePoints(t.runs, t.wickets, t.catches),
      }))
      .sort(
      (a, b) =>
        b.pointsOffJuniors - a.pointsOffJuniors ||
        b.runs - a.runs ||
        a.displayName.localeCompare(b.displayName),
    );
    return {
      title: switches.juniorBoardTitle ?? DEFAULT_JUNIOR_BOARD_TITLE,
      rows,
    };
  },
});

/**
 * The window a season covers, exactly as the Leaders board reads it: from
 * startedAt, and frozen at endedAt once the season is complete so a finished
 * season never quietly picks up a later match. Null means "not this org's
 * season", which every caller turns into an empty answer.
 */
async function seasonWindow(
  ctx: QueryCtx,
  orgId: Id<"orgs">,
  seasonId: Id<"seasons">,
): Promise<{ afterTs: number; beforeTs: number } | null> {
  const season = await ctx.db.get(seasonId);
  if (!season || String(season.orgId) !== String(orgId)) return null;
  const now = Date.now();
  return {
    afterTs: season.startedAt,
    beforeTs: Math.min(now, season.endedAt ?? now),
  };
}

/**
 * A finished season's shelf, rebuilt from what that season stamped when it
 * closed. Same rule the season page and its wrap cards already follow: history
 * is frozen, and a match edited, abandoned or deleted after the season ended
 * must not rewrite who won. Only the twelve shelf kinds come back — the six
 * legacy caps are a Leaders idea and have no card here — in SHELF order,
 * with tone.
 */
async function stampedShelfAwards(
  ctx: QueryCtx,
  awards: SeasonAward[],
): Promise<ShelfAward[]> {
  const mine = awards.filter((a) => isShelfKind(a.kind));
  const names = await resolveNames(
    ctx,
    mine.map((a) => String(a.userId)),
  );
  const byKind = new Map(mine.map((a) => [String(a.kind), a]));
  const out: ShelfAward[] = [];
  for (const kind of SHELF_KINDS) {
    const a = byKind.get(kind);
    if (!a) continue;
    out.push({
      kind,
      userId: a.userId,
      displayName: names.get(String(a.userId)) ?? "Player",
      value: a.value,
      display: a.display,
      tone: awardTone(kind),
      // Always empty: the stamp records the winner, not the field. A frozen
      // season cannot recompute who tied without recomputing the season.
      tiedWith: [],
    });
  }
  return out;
}

/**
 * The trophy shelf: one winner per award, honours then roasts. Regulars only,
 * same population as the season awards, so the live shelf and the stamped
 * season can never name different people off the same cricket.
 *
 * Always a season. A trophy is rolling — it moves to whoever claims it next —
 * and an all-time shelf would just freeze the same names forever, so there is
 * no all-time shelf to ask for.
 */
export const shelf = query({
  args: {
    token: v.optional(v.string()),
    orgId: v.id("orgs"),
    seasonId: v.id("seasons"),
  },
  handler: async (ctx, args) => {
    try {
      await requireOrgViewer(ctx, args.token, args.orgId);
    } catch {
      return null;
    }

    const season = await ctx.db.get(args.seasonId);
    if (!season || String(season.orgId) !== String(args.orgId)) return null;

    // A closed season serves the stamp it took when it ended. Recomputing it
    // would let a match edited afterwards rewrite history, and Records would
    // then disagree with that season's own wrap cards. Only the live season
    // is computed fresh — it is still up for grabs.
    //
    // The one exception is a season stamped before the twelve shelf awards
    // existed: its stamp holds only the legacy caps, so the filter above finds
    // nothing and the shelf would come back as twelve empty slots. There is no
    // history to honour there, so it recomputes. A *partial* stamp is still
    // authoritative — one shelf kind is enough — because mixing stamped and
    // recomputed winners on one board would name two people off one season.
    if (season.status === "complete") {
      const stamped = await stampedShelfAwards(ctx, season.awards ?? []);
      if (stamped.length > 0) return { awards: stamped };
    }

    const w = await seasonWindow(ctx, args.orgId, args.seasonId);
    if (!w) return null;
    const board = await loadRegularsBoard(ctx, args.orgId, w);
    return { awards: awardsFromShelf(board.shelf) };
  },
});

async function playerStatsFor(
  ctx: QueryCtx,
  args: {
    orgId: Id<"orgs">;
    userId: Id<"users">;
    seasonId?: Id<"seasons">;
    format?: BoardFormat;
  },
) {
  const player = await ctx.db.get(args.userId);
  if (!player) return null;

  let window: Window = {};
  if (args.seasonId) {
    const w = await seasonWindow(ctx, args.orgId, args.seasonId);
    if (!w) return null;
    window = w;
  }

  // The profile ranks against the whole board, so it still sums every
  // player's rows in the window — but its own log comes off its own rows.
  const set = await loadStampSet(ctx, args.orgId, window);
  const filter = { ...window, format: args.format };
  const snap = aggregateStamps(set, filter);
  snap.focus = await stampFocus(ctx, set, args.orgId, args.userId, filter);
  const { batting, bowling, focus } = snap;
  const names = await resolveNames(ctx, [
    ...Array.from(batting.keys()),
    ...Array.from(bowling.keys()),
  ]);
  const labels = await tagsForUsers(ctx, args.orgId, [
    ...Array.from(batting.keys()),
    ...Array.from(bowling.keys()),
    String(args.userId),
  ]);
  const key = String(args.userId);
  const bat = batting.get(key);
  const bowl = bowling.get(key);
  const best = bowl ? bestFigures(bowl) : null;

  // Matches of each format in the window, before the format filter, so the
  // profile only offers the Test / Limited switch to someone who played both.
  const formats = emptyFormats();
  for (const r of set.players) {
    if (String(r.userId) !== key || !inWindow(r, window)) continue;
    if (!r.named && !r.bat && !r.bowl) continue;
    formats[kindOf(r)] += 1;
  }

  let runOuts = 0;
  // Catches as the scorecard has them, for Held %. A drop is a drop against
  // anyone, so a catch off a junior counts as a chance taken.
  let realCatches = 0;
  for (const r of set.players) {
    if (String(r.userId) !== key || !inWindow(r, filter)) continue;
    runOuts += r.runOuts ?? 0;
    realCatches += r.catches + (r.offJuniors?.catches ?? 0);
  }

  // Rank against the Leaders board, so "#3 of 14" cannot disagree with what
  // the tab shows: visitors are in it only when the community shows them.
  const onBoard = await orgFeatureOn(ctx, args.orgId, "visitorsOnLeaders");
  const battingRows = boardFilter(
    stampTags(buildBattingRows(batting, names), labels),
    onBoard,
  );
  const bowlingRows = boardFilter(
    stampTags(buildBowlingRows(bowling, names), labels),
    onBoard,
  );
  const rankOf = (
    rows: Array<{ userId: Id<"users">; qualified: boolean }>,
  ) => {
    const ranked = rows.filter((r) => r.qualified);
    const idx = ranked.findIndex((r) => String(r.userId) === key);
    return idx >= 0 ? { rank: idx + 1, of: ranked.length } : null;
  };

  const counts = (m: Map<string, number>) =>
    Array.from(m.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count);

  // Four match-ups: for each situation this player can be in, the opponent
  // who gets the better of them and the one they get the better of. Both
  // sides of the same head-to-head tables, so the two always agree.
  const faced = Array.from(focus.byBowler.values()).filter((e) => e.balls > 0);
  const bowledAt = Array.from(focus.byBatter.values()).filter(
    (e) => e.balls > 0,
  );
  // A junior's balls have no runs in them, so a pace read leaves them out.
  const paceBalls = (e: Head2Head) => e.balls - e.juniorBalls;
  const enough = (list: Head2Head[]) =>
    list.filter((e) => paceBalls(e) >= NEMESIS_MIN_BALLS);
  const not = (list: Head2Head[], exclude: Head2Head | null) =>
    exclude ? list.filter((e) => e !== exclude) : list;
  const sr = (e: Head2Head) => (e.runs / paceBalls(e)) * 100;

  // Batting. Toughest is whoever takes the wicket most; failing that — a
  // batter whose dismissals are all run-outs has no bowler to their name —
  // whoever they score slowest against. Easiest is simply who they get after.
  const dismissers = faced.filter((e) => e.outs >= NEMESIS_MIN_OUTS);
  const batToughest = dismissers.length
    ? pickH2H(dismissers, (e) => e.outs)
    : pickH2H(enough(faced), sr, (a, b) => a < b);
  const batEasiest = pickH2H(not(enough(faced), batToughest), sr);

  // Bowling, mirrored: toughest is whoever scores most off them, easiest is
  // whoever they dismiss most — or keep quietest, if nobody qualifies.
  const bowlToughest = pickH2H(enough(bowledAt), (e) => e.runs);
  const victims = bowledAt.filter((e) => e.outs >= NEMESIS_MIN_OUTS);
  const bowlEasiest = victims.length
    ? pickH2H(not(victims, bowlToughest), (e) => e.outs)
    : pickH2H(not(enough(bowledAt), bowlToughest), sr, (a, b) => a < b);

  const fielderNemesis = pickH2H(
    Array.from(focus.byFielder.values()).filter(
      (e) => e.outs >= NEMESIS_MIN_OUTS,
    ),
    (e) => e.outs,
  );

  // One resolve covering the nemesis picks and every opponent in the full
  // per-bowler / per-batter tables (the picks are a subset of those lists,
  // plus the fielder nemesis which is not).
  const nemesisNames = await resolveNames(ctx, [
    ...faced.map((e) => String(e.userId)),
    ...bowledAt.map((e) => String(e.userId)),
    ...(fielderNemesis ? [String(fielderNemesis.userId)] : []),
  ]);
  const named = (e: Head2Head) => ({
    userId: e.userId,
    displayName: nemesisNames.get(String(e.userId)) ?? "Player",
    runs: e.runs,
    balls: e.balls,
    outs: e.outs,
  });

  // The full match-up tables behind the nemesis card: how this player fares
  // against every bowler they've faced, and every batter they've bowled to.
  // Most-faced opponents first — the rivalries with the deepest history.
  const matchupRow = (e: Head2Head) => ({
    userId: e.userId,
    displayName: nemesisNames.get(String(e.userId)) ?? "Player",
    runs: e.runs,
    balls: e.balls,
    outs: e.outs,
    fours: e.fours,
    sixes: e.sixes,
    dots: e.dots,
    strikeRate: e.balls > 0 ? (e.runs / e.balls) * 100 : 0,
  });
  const byEncounters = (
    a: { balls: number; runs: number },
    b: { balls: number; runs: number },
  ) => b.balls - a.balls || b.runs - a.runs;
  const vsBowlers = faced.map(matchupRow).sort(byEncounters);
  const vsBatters = bowledAt.map(matchupRow).sort(byEncounters);

  // Newest first — a profile is read for current form, not for history.
  const focusMatches = Array.from(focus.perMatch.values()).sort(
    (a, b) => b.match.createdAt - a.match.createdAt,
  );

  const sideLabel = async (m: Doc<"matches">, side: "A" | "B") => {
    const ids = side === "A" ? m.sideAPlayerIds : m.sideBPlayerIds;
    const captain = ids[0] ? await ctx.db.get(ids[0]) : null;
    return captainTeamLabel(
      side === "A" ? m.sideAName : m.sideBName,
      captain && "displayName" in captain
        ? (captain.displayName as string)
        : undefined,
    );
  };

  const log = await Promise.all(
    focusMatches.map(async (fm) => {
      const m = fm.match;
      const onA = m.sideAPlayerIds.some((id) => String(id) === key);
      const onB = m.sideBPlayerIds.some((id) => String(id) === key);
      // Common players turn out for both sides, so there is no "opponent"
      // and no win or loss to claim — say so rather than pick a side.
      const side = onA && !onB ? "A" : onB && !onA ? "B" : undefined;
      const work = fm.work;
      const args = work
        ? {
            onA,
            onB,
            winnerSide: m.winnerSide,
            pointsA: work.pointsA,
            pointsB: work.pointsB,
            teamA: work.teamA,
            teamB: work.teamB,
            sizeA: work.sizeA,
            sizeB: work.sizeB,
          }
        : null;
      const [labelA, labelB] = await Promise.all([
        sideLabel(m, "A"),
        sideLabel(m, "B"),
      ]);
      // Individuals: no opponent and no team result — won means the most
      // points that day.
      const solo = isIndividuals(m);
      return {
        matchId: m._id,
        date: m.createdAt,
        format: m.ruleSnapshot.format,
        individuals: solo,
        opponent: solo
          ? "Individuals"
          : side === "A"
            ? labelB
            : side === "B"
              ? labelA
              : `${labelA} v ${labelB}`,
        bothSides: !solo && side === undefined,
        result: solo
          ? (m.winnerUserIds ?? []).some((id) => String(id) === key)
            ? ("won" as const)
            : ("none" as const)
          : args
          ? matchResult(args)
          : side === undefined || m.winnerSide === undefined
            ? ("none" as const)
            : m.winnerSide === side
              ? ("won" as const)
              : ("lost" as const),
        contributionPct: args
          ? asPct(
              matchContribution({
                onA,
                onB,
                pointsA: args.pointsA,
                pointsB: args.pointsB,
                teamA: args.teamA,
                teamB: args.teamB,
              }),
            )
          : null,
        // A scorecard, so it can read higher than the career numbers. Innings
        // order within the match, so a Test reads "34 & 12*".
        bat: fm.logBat,
        bowl: fm.logBowl.map((s) => ({
          ...s,
          oversText: legalBallToOverText(s.legalBalls, 6),
        })),
      };
    }),
  );

  // The 30s and 50s on the career line, so counted, unlike the log.
  const scores = focusMatches
    .flatMap((fm) => Array.from(fm.bat.values()))
    .filter((b) => b.balls > 0 || b.out);

  let wins = 0;
  let decided = 0;
  const contribRows: Array<{ playerPoints: number; teamPoints: number }> = [];
  for (const fm of Array.from(focus.perMatch.values())) {
    const m = fm.match;
    const onA = m.sideAPlayerIds.some((id) => String(id) === key);
    const onB = m.sideBPlayerIds.some((id) => String(id) === key);
    const work = fm.work;
    if (!work) continue;
    if (m.winnerSide) {
      decided += 1;
      if (
        matchResult({
          onA,
          onB,
          winnerSide: m.winnerSide,
          pointsA: work.pointsA,
          pointsB: work.pointsB,
          teamA: work.teamA,
          teamB: work.teamB,
          sizeA: work.sizeA,
          sizeB: work.sizeB,
        }) === "won"
      ) {
        wins += 1;
      }
    }
    if (onA && onB) {
      contribRows.push({
        playerPoints: work.pointsA + work.pointsB,
        teamPoints: work.teamA + work.teamB,
      });
    } else if (onA) {
      contribRows.push({
        playerPoints: work.pointsA,
        teamPoints: work.teamA,
      });
    } else if (onB) {
      contribRows.push({
        playerPoints: work.pointsB,
        teamPoints: work.teamB,
      });
    }
  }

  return {
    userId: args.userId,
    displayName: player.displayName,
    isGuest: player.isGuest ?? false,
    playerTags: labels.get(key) ?? [],
    // An admin cannot take a tag, so the profile hides the tag buttons.
    isAdmin:
      (
        await ctx.db
          .query("orgMembers")
          .withIndex("by_org_user", (q) => q.eq("orgId", args.orgId).eq("userId", args.userId))
          .unique()
      )?.roles.includes("admin") ?? false,
    photoUrl: player.photoUrl,
    bio: player.bio,
    primaryRole: player.primaryRole,
    secondaryRole: player.secondaryRole,
    matchesPlayed: focus.perMatch.size,
    formats,
    fielding: {
      catches: snap.catches.get(key) ?? 0,
      realCatches,
      drops: snap.drops.get(key) ?? 0,
      runOuts,
    },
    record: {
      wins,
      decided,
      winPct: decided > 0 ? (wins / decided) * 100 : null,
      contributionPct: asPct(careerContribution(contribRows)),
    },
    /**
     * Both sides of every match-up, in one shape so the card can render all
     * four cells identically: name, runs off balls, and how often it ended
     * in a wicket. Nothing for the reader to convert in their head.
     */
    matchups: {
      batting: {
        toughest: batToughest ? named(batToughest) : null,
        easiest: batEasiest ? named(batEasiest) : null,
      },
      bowling: {
        toughest: bowlToughest ? named(bowlToughest) : null,
        easiest: bowlEasiest ? named(bowlEasiest) : null,
      },
      // Who keeps ending it in the field — across every dismissal, so it is
      // reported on its own rather than folded into a bowler's tally.
      fielder: fielderNemesis
        ? {
            userId: fielderNemesis.userId,
            displayName:
              nemesisNames.get(String(fielderNemesis.userId)) ?? "Player",
            outs: fielderNemesis.outs,
          }
        : null,
    },
    // The full match-up tables — every bowler faced, every batter bowled to.
    // vsBowlers reads as batting (runs scored, strike rate); vsBatters reads
    // as bowling (runs conceded, wickets), so each sits under its own card.
    vsBowlers,
    vsBatters,
    batting: bat
      ? {
          runs: bat.runs,
          innings: bat.innings.size,
          balls: bat.balls,
          fours: bat.fours,
          sixes: bat.sixes,
          dots: bat.dots,
          notOuts: Math.max(0, bat.innings.size - bat.dismissals),
          bestScore: bat.bestScore,
          strikeRate: bat.balls > 0 ? (bat.runs / bat.balls) * 100 : 0,
          average: bat.dismissals > 0 ? bat.runs / bat.dismissals : bat.runs,
          /** Share of runs that came in fours and sixes. */
          boundaryRuns: bat.fours * 4 + bat.sixes * 6,
          ...scoreCounts(scores),
          dismissalTypes: counts(focus.dismissalTypes),
          rank: rankOf(battingRows),
        }
      : null,
    bowling: bowl
      ? {
          wickets: bowl.wickets,
          oversText: legalBallToOverText(bowl.legalBalls, 6),
          legalBalls: bowl.legalBalls,
          runs: bowl.runs,
          dots: bowl.dots,
          innings: bowl.innings.size,
          countedBalls: bowl.countedBalls,
          countedRuns: bowl.countedRuns,
          countedOversText: legalBallToOverText(bowl.countedBalls, 6),
          // Good records, so balls and runs to juniors stay out, as they do
          // for the wickets beside them.
          economy:
            bowl.countedBalls > 0
              ? bowl.countedRuns / (bowl.countedBalls / 6)
              : 0,
          average: bowl.wickets > 0 ? bowl.countedRuns / bowl.wickets : null,
          /** Balls per wicket — the wicket-taker vs container axis. */
          strikeRate:
            bowl.wickets > 0 ? bowl.countedBalls / bowl.wickets : null,
          best: best ? `${best.wickets}/${best.runs}` : null,
          ...haulCounts(bowl.perInnings.values()),
          wicketTypes: counts(focus.wicketTypes),
          rank: rankOf(bowlingRows),
        }
      : null,
    log,
  };
}

const playerStatsArgs = {
  orgId: v.id("orgs"),
  userId: v.id("users"),
  /** Omit for the career numbers — the default every profile shows. */
  seasonId: v.optional(v.id("seasons")),
  /** Tests, teams limited or individuals only. Omit for all. */
  format: v.optional(boardFormat),
};

export const playerStats = query({
  args: { token: v.optional(v.string()), ...playerStatsArgs },
  handler: async (ctx, { token, ...args }) => {
    try {
      await requireOrgViewer(ctx, token, args.orgId);
    } catch {
      return null;
    }
    return playerStatsFor(ctx, args);
  },
});

/**
 * Two players head to head and side by side, for the compare screen.
 *
 * Read cost: both players' own `playerMatchStats` rows and A's own
 * `playerMatchups` rows in the window (by_org_user_date each), the two user
 * docs, one `orgMembers` row each (by_org_user; a sandbox also checks its
 * real community for a player missing from its copy), the org (and its
 * parent, for a sandbox) and the season. No community-wide read and no match
 * docs, so it stays the size of two careers.
 */
export const compare = query({
  args: {
    token: v.optional(v.string()),
    orgId: v.id("orgs"),
    userId: v.id("users"),
    otherId: v.id("users"),
    /** Omit for all time. */
    seasonId: v.optional(v.id("seasons")),
  },
  handler: async (ctx, { token, orgId, userId, otherId, seasonId }) => {
    try {
      await requireOrgViewer(ctx, token, orgId);
    } catch {
      return null;
    }
    if (String(userId) === String(otherId)) return null;
    if (!(await orgFeatureOn(ctx, orgId, "compare"))) return null;
    const [a, b] = await Promise.all([ctx.db.get(userId), ctx.db.get(otherId)]);
    if (!a || !b) return null;
    // Only players of this community, so a stray id cannot read anyone's name.
    // A sandbox copies its community's members; a player added to the real
    // community since still counts.
    const org = await ctx.db.get(orgId);
    const inCommunity = async (id: Id<"users">) => {
      for (const o of [orgId, org?.isSandbox ? org.sandboxForOrgId : undefined]) {
        if (!o) continue;
        const row = await ctx.db
          .query("orgMembers")
          .withIndex("by_org_user", (q) => q.eq("orgId", o).eq("userId", id))
          .unique();
        // Past players keep their history; a pending or rejected request
        // never made them part of the community.
        if (row && row.status !== "pending" && row.status !== "rejected") {
          return true;
        }
      }
      return false;
    };
    const [aIn, bIn] = await Promise.all([inCommunity(userId), inCommunity(otherId)]);
    if (!aIn || !bIn) return null;

    let window: Window = {};
    if (seasonId) {
      const w = await seasonWindow(ctx, orgId, seasonId);
      if (!w) return null;
      window = w;
    }
    const [lo, hi] = dateBounds(window);
    const ownRows = (id: Id<"users">) =>
      ctx.db
        .query("playerMatchStats")
        .withIndex("by_org_user_date", (q) =>
          q.eq("orgId", orgId).eq("userId", id).gte("date", lo).lt("date", hi),
        )
        .collect();
    const [rowsA, rowsB, matchups] = await Promise.all([
      ownRows(userId),
      ownRows(otherId),
      ctx.db
        .query("playerMatchups")
        .withIndex("by_org_user_date", (q) =>
          q.eq("orgId", orgId).eq("userId", userId).gte("date", lo).lt("date", hi),
        )
        .collect(),
    ]);

    // The fold is per player, so two players' rows sum exactly as they do
    // inside the whole board.
    const snap = aggregateStamps(
      { matches: [], players: [...rowsA, ...rowsB] },
      window,
    );
    const side = (id: Id<"users">, rows: Doc<"playerMatchStats">[]) => {
      const key = String(id);
      const bat = snap.batting.get(key);
      const bowl = snap.bowling.get(key);
      return {
        // The profile's own count: named, or batted or bowled without being named.
        matches: rows.filter(
          (r) => inWindow(r, window) && (r.named || r.bat || r.bowl),
        ).length,
        // A rate with nothing under it is null, not 0, so the screen shows
        // "–" and never calls an invented number the better one. Never out
        // means no batting average, not runs as the average.
        batting: bat
          ? {
              runs: bat.runs,
              average: bat.dismissals > 0 ? bat.runs / bat.dismissals : null,
              strikeRate:
                bat.balls > 0 ? (bat.runs / bat.balls) * 100 : null,
            }
          : null,
        bowling: bowl
          ? {
              wickets: bowl.wickets,
              economy:
                bowl.countedBalls > 0
                  ? bowl.countedRuns / (bowl.countedBalls / 6)
                  : null,
            }
          : null,
        catches: snap.catches.get(key) ?? 0,
        drops: snap.drops.get(key) ?? 0,
      };
    };

    // A's head-to-head rows are both directions: byBowler is A batting
    // against each bowler, byBatter is each batter against A's bowling — the
    // profile's vsBowlers and vsBatters. A junior's balls carry no runs, so
    // they stay out of the balls here as they do for the nemesis read.
    const otherKey = String(otherId);
    const aBats = { runs: 0, balls: 0, outs: 0 };
    const bBats = { runs: 0, balls: 0, outs: 0 };
    const met = new Map<string, number>();
    for (const r of matchups) {
      if (!inWindow(r, window)) continue;
      for (const [rows, into] of [
        [r.byBowler, aBats],
        [r.byBatter, bBats],
      ] as const) {
        for (const s of rows) {
          const balls = s.balls - (s.juniorBalls ?? 0);
          const k = String(s.userId);
          met.set(k, (met.get(k) ?? 0) + s.balls);
          if (k !== otherKey) continue;
          into.runs += s.runs;
          into.balls += balls;
          into.outs += s.outs;
        }
      }
    }

    return {
      a: { userId, displayName: a.displayName, ...side(userId, rowsA) },
      b: { userId: otherId, displayName: b.displayName, ...side(otherId, rowsB) },
      aBats,
      bBats,
      verdict: compareVerdict(aBats, bBats),
      /** Balls A has met each opponent, both ways — the picker's order. */
      met: Array.from(met, ([id, balls]) => ({ userId: id, balls })),
    };
  },
});

/**
 * Career milestones, all time and every format: the run and wicket ladders
 * (convex/lib/milestones.ts). Races are run among regulars, the same field as
 * Leaders and Records. Pass `userId` for one player's climb as well: every
 * rung they reached, where they finished in that race, and the next rung.
 */
export const milestones = query({
  args: {
    token: v.optional(v.string()),
    orgId: v.id("orgs"),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, { token, orgId, userId }) => {
    try {
      await requireOrgViewer(ctx, token, orgId);
    } catch {
      return null;
    }
    const { players } = await loadStampSet(ctx, orgId, {});
    const rowsBy = new Map<string, Doc<"playerMatchStats">[]>();
    for (const r of players) {
      const k = String(r.userId);
      const list = rowsBy.get(k);
      if (list) list.push(r);
      else rowsBy.set(k, [r]);
    }
    const keys = Array.from(rowsBy.keys());
    const tags = await tagsForUsers(ctx, orgId, keys);
    const regulars = keys.filter((k) => isBoardRegular(tags.get(k) ?? []));
    const field = regulars.map((k) =>
      climbOf(rowsBy.get(k)![0].userId, rowsBy.get(k)!),
    );
    const races = racesOf(field);
    const names = await resolveNames(ctx, regulars);
    const nameOf = (id: Id<"users">) => names.get(String(id)) ?? "Player";

    let player = null;
    if (userId) {
      const key = String(userId);
      const climb =
        field.find((c) => String(c.userId) === key) ??
        climbOf(userId, rowsBy.get(key) ?? []);
      const ladder = (kind: MilestoneKind) => ({
        total: climb[kind].total,
        series: climb[kind].series,
        ...rungsAround(kind, climb[kind].total),
        reached: climb[kind].reached.map((reach) => {
          const race = races.find(
            (r) => r.kind === kind && r.target === reach.target,
          );
          const idx =
            race?.finishers.findIndex((f) => String(f.userId) === key) ?? -1;
          return {
            ...reach,
            // Null for a visitor or junior: they climb, but race nobody.
            rank: idx >= 0 ? idx + 1 : null,
            of: race?.finishers.length ?? 0,
          };
        }),
      });
      player = { runs: ladder("runs"), wickets: ladder("wickets") };
    }

    // The open race on each ladder: the first rung nobody has reached yet,
    // and the three regulars closest to it.
    const chase = (kind: MilestoneKind) => {
      const leaders = field
        .filter((c) => c[kind].total > 0)
        .sort((a, b) => b[kind].total - a[kind].total)
        .slice(0, 3);
      if (leaders.length === 0) return null;
      return {
        target: rungsAround(kind, leaders[0][kind].total).next,
        leaders: leaders.map((c) => ({
          userId: c.userId,
          displayName: nameOf(c.userId),
          total: c[kind].total,
        })),
      };
    };

    return {
      races: races.map((r) => ({
        kind: r.kind,
        target: r.target,
        finishers: r.finishers.length,
        podium: r.finishers.slice(0, 3).map((f) => ({
          userId: f.userId,
          displayName: nameOf(f.userId),
          innings: f.reach.innings,
          date: f.reach.date,
        })),
      })),
      chase: { runs: chase("runs"), wickets: chase("wickets") },
      player,
    };
  },
});

// ─── Stamp upkeep and verification (internal) ────────────────

/**
 * Stamps every match in an org (or everywhere), a page at a time. Idempotent:
 * each match is cleared and refolded from its balls, and anything not
 * completed is simply cleared. Rerun with `continueCursor` until `isDone`.
 */
export const backfillStamps = internalMutation({
  args: {
    orgId: v.optional(v.id("orgs")),
    cursor: v.optional(v.union(v.string(), v.null())),
    /** Matches per call. Each reads its own balls, so keep it small. */
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const source = args.orgId
      ? ctx.db
          .query("matches")
          .withIndex("by_org", (q) => q.eq("orgId", args.orgId!))
      : ctx.db.query("matches");
    const page = await source.paginate({
      cursor: args.cursor ?? null,
      numItems: args.batchSize ?? 10,
    });
    let stamped = 0;
    for (const m of page.page) {
      if (await restampMatch(ctx, m._id)) stamped += 1;
    }
    return {
      scanned: page.page.length,
      stamped,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * After a backfill: every completed match that is not practice has a current
 * stamp and a frozen junior list, and nothing else is stamped. Empty
 * `mismatches` is a pass.
 */
export const checkStamps = internalQuery({
  args: { orgId: v.id("orgs") },
  handler: async (ctx, { orgId }) => {
    const mismatches: string[] = [];
    const completed = (
      await ctx.db
        .query("matches")
        .withIndex("by_org_status", (q) =>
          q.eq("orgId", orgId).eq("status", "completed"),
        )
        .collect()
    ).filter((m) => !m.practice);
    const stamped = await ctx.db
      .query("matchStats")
      .withIndex("by_org_date", (q) => q.eq("orgId", orgId))
      .collect();
    const stampedIds = new Set(stamped.map((m) => String(m.matchId)));
    const completedIds = new Set(completed.map((m) => String(m._id)));
    for (const m of completed) {
      if (!stampedIds.has(String(m._id)))
        mismatches.push(`match ${m._id}: completed but not stamped`);
      if (!m.juniorIds)
        mismatches.push(`match ${m._id}: completed with no junior list`);
    }
    for (const m of stamped) {
      if (!completedIds.has(String(m.matchId)))
        mismatches.push(`match ${m.matchId}: stamped but not completed`);
      // One restamp writes `potm`, `real`, `runOuts` and the real innings fields
      // together, so this one field shows the backfill reached the match.
      if (m.potm === undefined)
        mismatches.push(`match ${m.matchId}: stamped before the current fold`);
    }
    return { matchesCompleted: completed.length, mismatches };
  },
});

// ─── The counters ─────────────────────────────────────────────

/**
 * The landing page's live counter. Public: six numbers and nothing else, off
 * one stored row (convex/lib/totals.ts).
 */
export const siteTotals = query({
  args: {},
  handler: async (ctx) => pickCounter(await siteTotalsRow(ctx)),
});

/**
 * The card on top of Records: "<Community> in numbers", all time. The six
 * numbers come off one stored row. Player of the community is the top of the
 * all-time Players board, the same points and population as Leaders.
 */
export const communityCard = query({
  args: { token: v.optional(v.string()), orgId: v.id("orgs") },
  handler: async (ctx, { token, orgId }) => {
    try {
      await requireOrgViewer(ctx, token, orgId);
    } catch {
      return null;
    }
    const org = await ctx.db.get(orgId);
    if (!org) return null;
    const totals = pickCounter(await communityTotalsRow(ctx, orgId));
    const players = (
      await ctx.db
        .query("orgMembers")
        .withIndex("by_org_status", (q) => q.eq("orgId", orgId).eq("status", "active"))
        .collect()
    ).length;

    let top: { userId: Id<"users">; displayName: string; points: number } | null = null;
    type Leader = { userId: Id<"users">; displayName: string; value: number };
    let leaders: { batting: Leader[]; bowling: Leader[]; fielding: Leader[] } = {
      batting: [],
      bowling: [],
      fielding: [],
    };
    if (totals.matches > 0) {
      const snap = aggregateStamps(await loadStampSet(ctx, orgId, {}), {});
      const keys = [
        ...Array.from(snap.batting.keys()),
        ...Array.from(snap.bowling.keys()),
        ...Array.from(snap.catches.keys()),
      ];
      const names = await resolveNames(ctx, keys);
      const tags = await tagsForUsers(ctx, orgId, keys);
      const rows = boardFilter(
        stampTags(
          buildAllRoundRows(
            snap.points,
            snap.batting,
            snap.bowling,
            snap.catches,
            snap.allRoundMatches,
            names,
          ),
          tags,
        ),
        await orgFeatureOn(ctx, orgId, "visitorsOnLeaders"),
      );
      const first = rows[0];
      if (first) {
        top = { userId: first.userId, displayName: first.displayName, points: first.points };
      }
      const top3 = (pick: (r: (typeof rows)[number]) => number) =>
        rows
          .filter((r) => pick(r) > 0)
          .sort((x, y) => pick(y) - pick(x) || x.displayName.localeCompare(y.displayName))
          .slice(0, 3)
          .map((r) => ({ userId: r.userId, displayName: r.displayName, value: pick(r) }));
      leaders = {
        batting: top3((r) => r.runs),
        bowling: top3((r) => r.wickets),
        fielding: top3((r) => r.catches),
      };
    }
    return { name: org.name, ...totals, players, top, leaders };
  },
});

/**
 * Gives every stamped match of a community its share of the counters, once.
 * Stamps that already carry `totals` are skipped, so a rerun adds nothing.
 * Rerun with `continueCursor` until `isDone`. `dryRun` counts and writes
 * nothing.
 */
export const backfillTotals = internalMutation({
  args: {
    orgId: v.id("orgs"),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("matchStats")
      .withIndex("by_org_date", (q) => q.eq("orgId", args.orgId))
      .paginate({ cursor: args.cursor ?? null, numItems: args.batchSize ?? 20 });
    let filled = 0;
    for (const m of page.page) {
      if (m.totals) continue;
      filled += 1;
      if (args.dryRun) continue;
      const balls = await ctx.db
        .query("balls")
        .withIndex("by_match", (q) => q.eq("matchId", m.matchId))
        .collect();
      const totals = totalsOfBalls(balls);
      await ctx.db.patch(m._id, { totals });
      await moveMatchTotals(ctx, m.orgId, totals, 1);
    }
    return {
      scanned: page.page.length,
      filled,
      dryRun: args.dryRun ?? false,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Stored counters against a full recount of the ball log. Per community:
 * every completed, non-practice match. With no `orgId`: the site row against
 * the sum of open, real communities' rows. Empty `mismatches` is a pass.
 */
export const checkTotals = internalQuery({
  args: { orgId: v.optional(v.id("orgs")) },
  handler: async (ctx, { orgId }) => {
    const mismatches: string[] = [];
    const diff = (label: string, stored: Counter, want: Counter) => {
      for (const k of COUNTER_KEYS) {
        if (stored[k] !== want[k]) {
          mismatches.push(`${label}: ${k} stored ${stored[k]}, recount ${want[k]}`);
        }
      }
    };

    if (!orgId) {
      const want = { ...ZERO };
      for (const org of await ctx.db.query("orgs").collect()) {
        if (org.isSandbox || org.closedAt) continue;
        const row = pickCounter(await communityTotalsRow(ctx, org._id));
        for (const k of COUNTER_KEYS) want[k] += row[k];
      }
      const stored = pickCounter(await siteTotalsRow(ctx));
      diff("site", stored, want);
      return { stored, recount: want, mismatches };
    }

    const org = await ctx.db.get(orgId);
    const want = { ...ZERO };
    const completed = (
      await ctx.db
        .query("matches")
        .withIndex("by_org_status", (q) => q.eq("orgId", orgId).eq("status", "completed"))
        .collect()
    ).filter((m) => !m.practice);
    if (!org?.isSandbox) {
      for (const m of completed) {
        const balls = await ctx.db
          .query("balls")
          .withIndex("by_match", (q) => q.eq("matchId", m._id))
          .collect();
        const t = totalsOfBalls(balls);
        want.matches += 1;
        for (const k of COUNTER_KEYS) if (k !== "matches") want[k] += t[k];
        const stamp = await ctx.db
          .query("matchStats")
          .withIndex("by_match", (q) => q.eq("matchId", m._id))
          .first();
        if (!stamp?.totals) mismatches.push(`match ${m._id}: no totals on its stamp`);
      }
    }
    const stored = pickCounter(await communityTotalsRow(ctx, orgId));
    diff(`community ${orgId}`, stored, want);
    return { stored, recount: want, mismatches };
  },
});
