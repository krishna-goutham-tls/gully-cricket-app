"use client";

import { useAuth } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CoinToss } from "@/components/match/CoinToss";
import { SquadSheet } from "@/components/match/SquadSheet";
import { ConnectionChip } from "@/components/match/ConnectionChip";
import { FormatTile } from "@/components/match/FormatTile";
import { SettingRow, Stepper } from "@/components/match/SettingRow";
import {
  TestClockLine,
  TestClockOverlays,
  TestClockProvider,
  TestClockStatus,
} from "@/components/match/TestClock";
import { EmptyState } from "@/components/ui/EmptyState";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { buzzBall } from "@/lib/haptics";
import { formatBg, formatKind } from "@/lib/formatColor";
import {
  getLastDurationMinutes,
  getLastOvers,
  getLastOversPerPlayer,
} from "@/lib/session";
import {
  DEFAULT_TEST_MINUTES,
  MAX_TEST_MINUTES,
  MIN_TEST_MINUTES,
} from "@/convex/lib/clock";
import { matchBoardLabel, matchBoardLine } from "@/lib/matchBoard";
import { useWakeLock } from "@/lib/useWakeLock";
import { cn, errorMessage } from "@/lib/utils";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  Eye,
  Undo2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Sheet =
  | null
  | { kind: "extra"; type: "bye" | "legbye" | "noball" | "wide" }
  | { kind: "wicket" }
  | { kind: "bowler" }
  | { kind: "opener"; slot: "striker" | "non" }
  | { kind: "format" }
  | { kind: "batsman" }
  | { kind: "retire" }
  | { kind: "squad" }
  | { kind: "drop" };

const WICKET_TYPES = [
  { id: "bowled", label: "Bowled" },
  { id: "caught", label: "Caught" },
  { id: "lbw", label: "LBW" },
  { id: "runout", label: "Run out" },
  { id: "stumped", label: "Stumped" },
  { id: "hitwicket", label: "Hit wicket" },
  { id: "other", label: "Other" },
] as const;

type BallChip = {
  _id: string;
  runsBat: number;
  extrasType?: string;
  extrasRuns: number;
  isWicket: boolean;
  isLegal: boolean;
  isRetire?: boolean;
};

/** A tapped ball the server has not confirmed yet. */
type PendingBall = Omit<BallChip, "_id">;

function ballLabel(b: {
  runsBat: number;
  extrasType?: string;
  extrasRuns: number;
  isWicket: boolean;
  isRetire?: boolean;
}) {
  if (b.isRetire) return "R";
  if (b.isWicket) return "W";
  if (b.extrasType === "wide")
    return b.extrasRuns > 1 ? `Wd${b.extrasRuns - 1}` : "Wd";
  if (b.extrasType === "noball")
    return b.runsBat > 0 ? `Nb${b.runsBat}` : "Nb";
  if (b.extrasType === "bye") return `B${b.extrasRuns}`;
  if (b.extrasType === "legbye") return `Lb${b.extrasRuns}`;
  // A dot ball is still a scored delivery — showing the digit keeps every
  // chip in the over reading as "runs off this ball", dot included.
  return String(b.runsBat);
}

function chipClass(b: BallChip) {
  if (b.isRetire) return "bg-white/15 text-bg/70";
  if (b.isWicket) return "bg-danger text-white";
  // Wides/no-balls don't consume a slot — amber so the eye reads "extra ball"
  if (b.extrasType === "wide" || b.extrasType === "noball")
    return "bg-accent/30 text-accent";
  if (b.extrasType) return "bg-white/15 text-bg/80";
  if (b.runsBat >= 4) return "bg-accent text-ink";
  return "bg-white/10 text-bg";
}

/** The over in progress: filled chips plus grey placeholders for balls left. */
function OverTracker({
  current,
  prev,
  ballsPerOver,
  pending,
}: {
  current: BallChip[];
  prev: BallChip[];
  ballsPerOver: number;
  /** Shown outlined until the server's copy of the ball replaces it. */
  pending: PendingBall | null;
}) {
  const legalSoFar =
    current.filter((b) => b.isLegal).length + (pending?.isLegal ? 1 : 0);
  const placeholders = Math.max(0, ballsPerOver - legalSoFar);
  return (
    <div className="mt-4 flex flex-col items-center gap-1.5">
      {prev.length > 0 ? (
        <div className="flex flex-wrap justify-center gap-1 opacity-40">
          {prev.map((b) => (
            <span
              key={b._id}
              className={cn(
                "tabular flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold",
                chipClass(b),
              )}
            >
              {ballLabel(b)}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap justify-center gap-1.5">
        {current.map((b) => (
          <span
            key={b._id}
            className={cn(
              "tabular flex h-7 min-w-7 items-center justify-center rounded-full px-2 text-[11px] font-semibold",
              chipClass(b),
            )}
          >
            {ballLabel(b)}
          </span>
        ))}
        {pending ? (
          <span
            aria-label="Sending"
            className="tabular flex h-7 min-w-7 items-center justify-center rounded-full border border-dashed border-bg/70 px-2 text-[11px] font-semibold text-bg/70"
          >
            {ballLabel(pending)}
          </span>
        ) : null}
        {Array.from({ length: placeholders }, (_, i) => (
          <span
            key={`slot-${i}`}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/20"
          >
            <span className="h-1 w-1 rounded-full bg-white/25" />
          </span>
        ))}
      </div>
    </div>
  );
}

export default function ScorePage() {
  const params = useParams();
  const matchId = params.id as Id<"matches">;
  const router = useRouter();
  const { token, activeOrgId, user, isObserver, features } = useAuth();
  const state = useQuery(
    api.scoring.liveState,
    token ? { token, matchId } : "skip",
  );
  const setPlayerSides = useMutation(api.matches.setPlayerSides);
  const addGuest = useMutation(api.players.addGuest);
  const recordBall = useMutation(api.scoring.recordBall);
  const undoLastBall = useMutation(api.scoring.undoLastBall);
  const setBowler = useMutation(api.scoring.setBowler);
  const changeOpener = useMutation(api.scoring.changeOpener);
  const switchFormat = useMutation(api.scoring.switchFormat);
  const setNextBatsman = useMutation(api.scoring.setNextBatsman);
  const retireBatsman = useMutation(api.scoring.retireBatsman);
  const tagDrop = useMutation(api.scoring.tagDrop);
  const endInnings = useMutation(api.scoring.endInnings);
  const setBattingFirst = useMutation(api.scoring.setBattingFirst);
  const startInnings = useMutation(api.scoring.startInnings);
  const pauseClock = useMutation(api.scoring.pauseClock);
  const resumeClock = useMutation(api.scoring.resumeClock);
  const keepPlayingAfterTime = useMutation(api.scoring.keepPlayingAfterTime);
  const endMatchNow = useMutation(api.scoring.endMatchNow);

  const [sheet, setSheet] = useState<Sheet>(null);
  const [wicketType, setWicketType] = useState<string>("bowled");
  const [playerOutId, setPlayerOutId] = useState<string | null>(null);
  const [fielderId, setFielderId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // State lags a render behind; the ref stops a double-tap in the same frame
  // from sending two balls against one server state.
  const inFlight = useRef(false);
  const [pendingBall, setPendingBall] = useState<PendingBall | null>(null);
  const [pulse, setPulse] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickStriker, setPickStriker] = useState<string | null>(null);
  const [pickNon, setPickNon] = useState<string | null>(null);
  const [pickBowler, setPickBowler] = useState<string | null>(null);
  const [pickSide, setPickSide] = useState<"A" | "B" | null>(null);
  const [retireTarget, setRetireTarget] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [squadBusyId, setSquadBusyId] = useState<string | null>(null);
  // Switch format: the format tapped, and the overs or minutes it starts with.
  const [switchTo, setSwitchTo] = useState<"limited" | "test" | null>(null);
  const [switchOvers, setSwitchOvers] = useState(0);
  const [switchMinutes, setSwitchMinutes] = useState(0);
  // Minutes since innings 1 began, taken when the sheet opens.
  const [switchPlayedMinutes, setSwitchPlayedMinutes] = useState(0);
  // userId pins the message under the row it came from; null = the guest box.
  const [squadError, setSquadError] = useState<{
    userId: string | null;
    message: string;
  } | null>(null);
  const [guestBusy, setGuestBusy] = useState(false);
  const [confirmEndInnings, setConfirmEndInnings] = useState(false);
  // Absent-player guard: someone not in either squad who lands on the pad
  // (deep link, "Continue scoring" from the match card, a stale bookmark)
  // gets steered to the spectator view by default — any org member is still
  // allowed to score, so this is a one-tap override, never a hard block.
  const [spectatorOverride, setSpectatorOverride] = useState(false);

  useEffect(() => {
    if (!isObserver) return;
    if (state === undefined || state === null) return;
    if (state.status === "live") {
      router.replace(`/matches/${matchId}/watch`);
    } else {
      router.replace(`/matches/${matchId}`);
    }
  }, [isObserver, state, matchId, router]);

  // Keep the scorer's screen awake for the whole live match, breaks included.
  useWakeLock(state?.status === "live" && !isObserver);

  // Subscribed to only while the squad sheet is open — the scoring screen is
  // the hot path and doesn't otherwise need the org pool.
  const pool = useQuery(
    api.players.listOrgPlayers,
    token && activeOrgId && sheet?.kind === "squad"
      ? { token, orgId: activeOrgId }
      : "skip",
  );
  // Same for the community's last settings: only while Switch format is open.
  const lastSettings = useQuery(
    api.matches.lastSettings,
    token && activeOrgId && sheet?.kind === "format"
      ? { token, orgId: activeOrgId }
      : "skip",
  );

  /**
   * One scoring action at a time. The pad stays locked until the server
   * answers, because the next ball depends on what this one did (over done,
   * new batter, innings over). A ball shows as a pending chip straight away;
   * Convex holds the mutation while offline and sends it once signal returns,
   * and the promise resolves only after the live state includes the ball, so
   * the pending chip hands over to the real one without a gap.
   */
  async function tap(
    label: string,
    fn: () => Promise<unknown>,
    ball?: PendingBall,
  ) {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setBusy(true);
    setPulse(label);
    if (ball) {
      setPendingBall(ball);
      buzzBall(
        ball.isWicket ? "wicket" : ball.runsBat >= 4 ? "boundary" : "ball",
      );
    }
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e, "That didn’t register — try again"));
    } finally {
      inFlight.current = false;
      setBusy(false);
      setPendingBall(null);
      setTimeout(() => setPulse(null), 180);
    }
  }

  function openSquad() {
    setSquadError(null);
    setSheet({ kind: "squad" });
  }

  /**
   * One call does every squad move: adding a late arrival to a side or both,
   * releasing a common player to a single side, or (empty `sides`) taking
   * someone who has not played back out of the match.
   */
  async function assignSides(userId: string, sides: Array<"A" | "B">) {
    if (!token || squadBusyId) return false;
    setSquadError(null);
    setSquadBusyId(userId);
    try {
      await setPlayerSides({
        token,
        matchId,
        userId: userId as Id<"users">,
        sides,
      });
      return true;
    } catch (e) {
      setSquadError({
        userId,
        message: errorMessage(e, "Could not update the squads"),
      });
      return false;
    } finally {
      setSquadBusyId(null);
    }
  }

  async function addGuestPlayer(typed: string) {
    const name = typed.trim();
    if (!token || !activeOrgId || name.length < 2 || guestBusy) return;
    setSquadError(null);
    setGuestBusy(true);
    try {
      await addGuest({ token, orgId: activeOrgId, name });
    } catch (e) {
      setSquadError({
        userId: null,
        message: errorMessage(e, "Could not add that player"),
      });
    } finally {
      setGuestBusy(false);
    }
  }

  async function sendRuns(runs: number) {
    if (!token) return;
    await tap(
      String(runs),
      () => recordBall({ token, matchId, runsBat: runs, extrasRuns: 0 }),
      { runsBat: runs, extrasRuns: 0, isWicket: false, isLegal: true },
    );
  }

  // Sheets close on the tap, not on the server's answer, so the pending chip
  // is in view on a slow signal.
  // A wide is +1; runs they ran on it are extras too, charged to the bowler.
  async function sendWide(ran: number) {
    if (!token) return;
    setSheet(null);
    await tap(
      "wide",
      () =>
        recordBall({
          token,
          matchId,
          runsBat: 0,
          extrasType: "wide",
          extrasRuns: 1 + ran,
        }),
      {
        runsBat: 0,
        extrasType: "wide",
        extrasRuns: 1 + ran,
        isWicket: false,
        isLegal: false,
      },
    );
  }

  async function sendNoBall(runsBat: number) {
    if (!token) return;
    setSheet(null);
    await tap(
      "noball",
      () =>
        recordBall({
          token,
          matchId,
          runsBat,
          extrasType: "noball",
          extrasRuns: 1,
        }),
      {
        runsBat,
        extrasType: "noball",
        extrasRuns: 1,
        isWicket: false,
        isLegal: false,
      },
    );
  }

  async function sendByeLb(type: "bye" | "legbye", runs: number) {
    if (!token) return;
    setSheet(null);
    await tap(
      type,
      () =>
        recordBall({
          token,
          matchId,
          runsBat: 0,
          extrasType: type,
          extrasRuns: runs,
        }),
      {
        runsBat: 0,
        extrasType: type,
        extrasRuns: runs,
        isWicket: false,
        isLegal: true,
      },
    );
  }

  async function sendWicket() {
    if (!token || !playerOutId) return;
    const needsFielder =
      wicketType === "caught" ||
      wicketType === "runout" ||
      wicketType === "stumped";
    setSheet(null);
    await tap(
      "W",
      () =>
        recordBall({
          token,
          matchId,
          runsBat: 0,
          extrasRuns: 0,
          isWicket: true,
          wicketType: wicketType as
            | "bowled"
            | "caught"
            | "lbw"
            | "runout"
            | "stumped"
            | "hitwicket"
            | "other",
          playerOutId: playerOutId as Id<"users">,
          fielderId:
            needsFielder && fielderId ? (fielderId as Id<"users">) : undefined,
        }),
      { runsBat: 0, extrasRuns: 0, isWicket: true, isLegal: true },
    );
    setPlayerOutId(null);
    setFielderId(null);
  }

  if (state === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }
  if (state === null) {
    return (
      <div className="px-5 py-8">
        <EmptyState title="Match not found" />
      </div>
    );
  }

  // Individuals: one list, nobody's team. Null for a teams match.
  const ind = state.individuals;
  const matchTitle = ind
    ? "Individuals"
    : `${state.sideA.name} vs ${state.sideB.name}`;
  const viewerInSquad = !!(
    user &&
    (state.sideA.players.some((p) => String(p.userId) === String(user._id)) ||
      state.sideB.players.some((p) => String(p.userId) === String(user._id)))
  );

  // Gully cricket lets any active org member score, so this never blocks —
  // it just defaults an absent player to the calm read-only view instead of
  // dropping them straight onto a live pad they have no reason to be on.
  if (
    state.status === "live" &&
    !viewerInSquad &&
    !spectatorOverride
  ) {
    return (
      <div className="flex min-h-dvh flex-col bg-bg px-5 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(var(--safe-top)+1rem)]">
        <Link
          href="/home"
          className="-ml-3 flex h-11 w-11 items-center justify-center rounded-xl text-muted active:bg-ink/[0.04]"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex flex-1 flex-col justify-center text-center">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
            Live now
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-ink">
            {matchTitle}
          </h1>
          <p className="mt-2 text-[13px] text-muted">
            You&apos;re not in today&apos;s squad — watch along instead.
          </p>
          <Link
            href={`/matches/${matchId}/watch`}
            className="mt-8 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-ink text-[15px] font-semibold text-bg shadow-card active:scale-[0.98]"
          >
            <Eye className="h-5 w-5" strokeWidth={2.4} />
            Watch live
          </Link>
          {state.canScore ? (
            <button
              type="button"
              onClick={() => setSpectatorOverride(true)}
              className="mt-4 min-h-11 text-[13px] font-medium text-muted underline underline-offset-4"
            >
              I&apos;m scoring instead
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  // ── Who bats first ──
  if (state.phase === "need_batting_side") {
    return (
      <CoinToss
        sideA={state.sideA}
        sideB={state.sideB}
        busy={busy}
        error={error}
        onPickBatting={(side) =>
          tap("side", async () => {
            if (!token) return;
            await setBattingFirst({ token, matchId, side });
          })
        }
      />
    );
  }

  const solo = state.ruleSnapshot.battingModeDefault === "single";

  // ── Openers (any innings) ──
  if (state.phase === "need_openers" || state.phase === "innings_break") {
    const isBreak = state.phase === "innings_break";
    const bi = state.breakInfo;
    const battingSide: "A" | "B" = isBreak
      ? bi?.canChooseSide && pickSide
        ? pickSide
        : (bi?.defaultBattingSide ?? "A")
      : (state.battingFirst ?? "A");
    const batting = battingSide === "A" ? state.sideA : state.sideB;
    const bowling = battingSide === "A" ? state.sideB : state.sideA;
    const target = isBreak ? (bi?.target ?? null) : null;
    const isFollowOn = isBreak && bi?.followOnSide === battingSide;
    const ready = pickStriker && (solo || pickNon) && pickBowler;

    return (
      <TestClockProvider
        clock={state.clock}
        role="scorer"
        matchId={matchId}
        onPause={
          token ? () => pauseClock({ token, matchId }) : undefined
        }
        onResume={
          token ? () => resumeClock({ token, matchId }) : undefined
        }
        onKeepPlaying={
          token
            ? () => keepPlayingAfterTime({ token, matchId })
            : undefined
        }
        onEndMatch={
          token
            ? () =>
                tap("end", async () => {
                  await endMatchNow({ token, matchId });
                })
            : undefined
        }
      >
      <div className="min-h-dvh bg-bg px-5 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(var(--safe-top)+1rem)]">
        <Link
          href="/home"
          className="-ml-3 flex h-11 w-11 items-center justify-center rounded-xl text-muted active:bg-ink/[0.04]"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
          {isBreak
            ? target !== null
              ? `Target ${target}`
              : (bi?.leadText ?? "Innings break")
            : `${batting.name} bat first`}
        </h1>
        <p className="mt-1.5 text-[13px] text-muted">
          {isBreak
            ? `${batting.name} bat${isFollowOn ? " again — follow-on" : ""} — pick ${
                solo ? "the first batter" : "the openers"
              }.`
            : solo
              ? "Pick the batter and opening bowler."
              : "Pick the openers and opening bowler."}
        </p>
        <TestClockLine tone="paper" />
        <TestClockStatus />
        {error ? <p className="mt-4 text-[13px] text-danger">{error}</p> : null}
        <div className="mt-6 space-y-4">
          {isBreak && bi?.canChooseSide && bi.followOnSide ? (
            <div className="rounded-2xl border border-line bg-surface p-4">
              <p className="text-[13px] font-medium text-muted">
                Who bats innings 3?
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(
                  [
                    { side: bi.defaultBattingSide, note: "normal order" },
                    { side: bi.followOnSide, note: "follow on" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.side}
                    type="button"
                    onClick={() => {
                      setPickSide(opt.side);
                      setPickStriker(null);
                      setPickNon(null);
                      setPickBowler(null);
                    }}
                    className={cn(
                      "min-h-11 rounded-2xl border px-3 py-3 text-left text-[15px] font-medium active:scale-[0.98]",
                      battingSide === opt.side
                        ? "border-accent bg-accent-soft text-accent-deep"
                        : "border-line text-ink",
                    )}
                  >
                    {opt.side === "A" ? state.sideA.name : state.sideB.name}
                    <span className="block text-[11px] font-normal text-faint">
                      {opt.note}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <Picker
            label={solo ? "Opening batter" : "Striker"}
            players={batting.players}
            selected={pickStriker}
            disabledIds={pickNon ? [pickNon] : []}
            onSelect={setPickStriker}
          />
          {solo ? null : (
            <Picker
              label="Non-striker"
              players={batting.players}
              selected={pickNon}
              disabledIds={pickStriker ? [pickStriker] : []}
              onSelect={setPickNon}
            />
          )}
          <Picker
            label="Opening bowler"
            players={bowling.players.filter(
              (p) =>
                String(p.userId) !== pickStriker &&
                String(p.userId) !== pickNon,
            )}
            selected={pickBowler}
            disabledIds={[]}
            onSelect={setPickBowler}
          />
          <Button
            fullWidth
            disabled={busy || !ready || !token}
            onClick={() =>
              tap("start", async () => {
                if (!token || !pickStriker || !pickBowler) return;
                if (!solo && !pickNon) return;
                await startInnings({
                  token,
                  matchId,
                  strikerId: pickStriker as Id<"users">,
                  nonStrikerId: solo ? undefined : (pickNon as Id<"users">),
                  openingBowlerId: pickBowler as Id<"users">,
                  battingSide:
                    isBreak && bi?.canChooseSide ? battingSide : undefined,
                });
                setPickStriker(null);
                setPickNon(null);
                setPickBowler(null);
                setPickSide(null);
              })
            }
          >
            {isBreak
              ? `Start innings ${bi?.nextInningsNo ?? 2}`
              : "Start scoring"}
          </Button>
          {isBreak && token ? (
            <Button
              variant="ghost"
              fullWidth
              disabled={busy}
              onClick={() =>
                tap("undo", async () => {
                  await undoLastBall({ token, matchId });
                })
              }
            >
              Undo last ball
            </Button>
          ) : null}
        </div>
        <TestClockOverlays />
      </div>
      </TestClockProvider>
    );
  }

  if (state.status === "completed" || state.status === "abandoned") {
    return (
      <div className="flex min-h-dvh flex-col bg-bg px-5 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(var(--safe-top)+1rem)]">
        <div className="flex flex-1 flex-col justify-center text-center">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
            {state.status === "abandoned" ? "Abandoned" : "Match complete"}
          </p>
          <h1 className="mt-3 text-2xl font-semibold text-ink">
            {state.resultText ?? matchTitle}
          </h1>
          {state.status === "completed" && token ? (
            <Button
              variant="ghost"
              fullWidth
              className="mt-8"
              disabled={busy}
              onClick={() =>
                tap("undo", async () => {
                  await undoLastBall({ token, matchId });
                })
              }
            >
              Undo last ball
            </Button>
          ) : null}
          <Button
            fullWidth
            className={state.status === "completed" ? "mt-3" : "mt-8"}
            onClick={() => router.push(`/matches/${matchId}`)}
          >
            View scorecard
          </Button>
          <Button
            variant="ghost"
            fullWidth
            className="mt-2"
            onClick={() => router.push("/home")}
          >
            Home
          </Button>
        </div>
      </div>
    );
  }

  const live = state.live;
  if (!live) {
    return (
      <div className="px-5 py-8">
        <EmptyState title="Waiting for live state" />
      </div>
    );
  }

  const lastMan =
    !solo &&
    (state.ruleSnapshot.lastBatsmanAlone ?? true) &&
    !!live.striker &&
    !live.nonStriker;
  const oneBatter = solo || lastMan;

  const battingName =
    live.battingSide === "A" ? state.sideA.name : state.sideB.name;
  const fieldingPlayers =
    live.battingSide === "A" ? state.sideB.players : state.sideA.players;
  // Gully cricket: when a side is short, batting-side players often field or
  // keep for the bowling side. So the fielder picker offers everyone in the
  // match (both sides, common players deduped), minus whoever physically
  // cannot be fielding right now — the two batters at the crease and the
  // batter being given out on this ball. Bowling-side players come first
  // (styled as before); batting-side helpers are appended and gold-marked.
  const battingPlayers =
    live.battingSide === "A" ? state.sideA.players : state.sideB.players;
  const fielderCandidates = (() => {
    const excluded = new Set(
      [live.striker?.userId, live.nonStriker?.userId, playerOutId]
        .filter(Boolean)
        .map(String),
    );
    const seen = new Set<string>();
    const bowlingSide = fieldingPlayers
      .filter((p) => !excluded.has(String(p.userId)))
      .map((p) => {
        seen.add(String(p.userId));
        return { ...p, fromBattingSide: false };
      });
    const battingSideHelpers = battingPlayers
      .filter((p) => {
        const id = String(p.userId);
        return !excluded.has(id) && !seen.has(id);
      })
      .map((p) => {
        seen.add(String(p.userId));
        return { ...p, fromBattingSide: true };
      });
    return [...bowlingSide, ...battingSideHelpers];
  })();
  // Who could have dropped the last ball: same "both sides can field" logic
  // as the caught-fielder picker above, minus the batters currently at the
  // crease (they can't be fielding their own delivery).
  const dropCandidates = (() => {
    const excluded = new Set(
      [live.striker?.userId, live.nonStriker?.userId].filter(Boolean).map(String),
    );
    const seen = new Set<string>();
    const bowlingSide = fieldingPlayers
      .filter((p) => !excluded.has(String(p.userId)))
      .map((p) => {
        seen.add(String(p.userId));
        return { ...p, fromBattingSide: false };
      });
    const battingSideHelpers = battingPlayers
      .filter((p) => {
        const id = String(p.userId);
        return !excluded.has(id) && !seen.has(id);
      })
      .map((p) => {
        seen.add(String(p.userId));
        return { ...p, fromBattingSide: true };
      });
    return [...bowlingSide, ...battingSideHelpers];
  })();
  const locked = live.needBowler || live.needBatsman || live.needRetire || busy;
  const canChangeBowler =
    !live.needBowler &&
    !!live.bowler &&
    live.currentOverBalls.filter((b) => !b.isRetire).length === 0;

  const isTest = state.ruleSnapshot.inningsPerSide === 2;

  // Before the first ball of an innings (a retire counts as one) either
  // batter can still change: picked in a hurry, or someone else padded up.
  const canChangeOpeners =
    live.lastBalls.length === 0 && !live.needBatsman && !!live.striker;

  // ODI ⇄ Test while innings 1 is on: the group picked one and meant the
  // other, or decided to play on. A series keeps its format.
  const currentFormat = isTest ? "test" : "limited";
  // Null unless a teams friendly is in innings 1 (series keep their format).
  const formatSwitch = state.formatSwitch;
  const canSwitchFormat = !!formatSwitch && (isTest || features.testMatches);
  // ODI caps must fit what innings 1 has done; null = none does.
  const minOversPerPlayer = formatSwitch?.minOversPerPlayer ?? null;
  // A Test's clock runs from the start of innings 1, so it needs time left:
  // the least minutes is the next stepper step above the time played.
  const minSwitchMinutes = Math.max(
    MIN_TEST_MINUTES,
    (Math.floor(switchPlayedMinutes / 5) + 1) * 5,
  );
  // ODI overs must stay above what is bowled, so a switch never ends innings 1.
  const minSwitchOvers =
    Math.floor(live.legalBalls / state.ruleSnapshot.ballsPerOver) + 1;
  // Defaults: the community's last match of that format, else this phone.
  const switchDefaults = (() => {
    const odi = lastSettings?.odi;
    const test = lastSettings?.test;
    const mins = test?.minutes;
    const opp = odi?.oversPerPlayer;
    return {
      odiOvers: Math.max(minSwitchOvers, odi?.overs ?? getLastOvers("limited")),
      oversPerPlayer: Math.max(
        minOversPerPlayer ?? 2,
        opp !== undefined && Number.isInteger(opp) && opp >= 2 && opp <= 20 && opp % 2 === 0
          ? opp
          : getLastOversPerPlayer(),
      ),
      testOvers: Math.max(minSwitchOvers, test?.overs ?? getLastOvers("test")),
      testMinutes: Math.min(
        MAX_TEST_MINUTES,
        Math.max(
          minSwitchMinutes,
          mins !== undefined &&
            Number.isInteger(mins) &&
            mins >= MIN_TEST_MINUTES &&
            mins <= MAX_TEST_MINUTES
            ? mins
            : test
              ? DEFAULT_TEST_MINUTES
              : getLastDurationMinutes(),
        ),
      ),
    };
  })();
  // 0 = not touched yet: show the default, which may still be loading.
  const shownSwitchOvers = switchOvers || switchDefaults.odiOvers;
  const shownSwitchMinutes = switchMinutes || switchDefaults.testMinutes;
  function openSwitchFormat() {
    setSwitchTo(null);
    setSwitchOvers(0);
    setSwitchMinutes(0);
    setSwitchPlayedMinutes(
      formatSwitch ? (Date.now() - formatSwitch.startedAt) / 60000 : 0,
    );
    setSheet({ kind: "format" });
  }

  const aggBat = state.innings
    .filter((i) => i.battingSide === live.battingSide)
    .reduce((s, i) => s + i.totalRuns, 0);
  const aggOther = state.innings
    .filter((i) => i.battingSide !== live.battingSide)
    .reduce((s, i) => s + i.totalRuns, 0);
  const declareMode = isTest && aggBat > aggOther;
  const board = live.battingSide
    ? matchBoardLine({
        inningsPerSide: state.ruleSnapshot.inningsPerSide ?? 1,
        innings: state.innings,
        live: {
          battingSide: live.battingSide,
          totalRuns: live.totalRuns,
          inningsNo: live.inningsNo,
          currentInningsId: live.currentInningsId,
          target: live.target,
        },
      })
    : null;
  const isFollowOnInnings =
    isTest &&
    live.inningsNo === 3 &&
    state.innings.find((i) => i.inningsNo === 2)?.battingSide ===
      live.battingSide;

  // A bowler needed part-way through an over means the bowler went in to bat
  // (common players are in both squads) — not the usual end-of-over change.
  const ballsLeftInOver =
    state.ruleSnapshot.ballsPerOver - live.ballsThisOver;
  const midOverBowlerChange = live.needBowler && live.ballsThisOver > 0;

  const needsFielder =
    wicketType === "caught" ||
    wicketType === "runout" ||
    wicketType === "stumped";
  const fielderRequired = wicketType === "caught" || wicketType === "stumped";

  // Empty picker = a dead end (both pickers are undismissable), so undo is the
  // only way back. The last logged event decides how we name it.
  const lastLogged = live.lastBalls[live.lastBalls.length - 1];
  const lastWasRetire = lastLogged?.isRetire ?? false;
  // Listed-but-locked batters (quota spent, no spare balls) are not a way out,
  // so the dead end is measured in batters who can actually be tapped.
  const noBatterToFollow = !state.availableBatsmen.some((p) => p.selectable);
  // Same dead end on the bowling side: every eligible bowler can be excluded
  // at once (the last bowler, plus any common player currently batting).
  const noBowlerToFollow = state.availableBowlers.length === 0;

  // Squad sheet: everyone in the match first (in the order they were drafted),
  // then the rest of the org pool as "not playing" so late arrivals are one tap.
  const squadRows = (() => {
    const sidesOf = new Map<string, Array<"A" | "B">>();
    const order: Array<{ userId: string; displayName: string }> = [];
    for (const [side, info] of [
      ["A", state.sideA],
      ["B", state.sideB],
    ] as const) {
      for (const p of info.players) {
        const id = String(p.userId);
        const existing = sidesOf.get(id);
        if (existing) {
          existing.push(side);
        } else {
          sidesOf.set(id, [side]);
          order.push({ userId: id, displayName: p.displayName });
        }
      }
    }
    const rows = order.map((p) => ({ ...p, sides: sidesOf.get(p.userId)! }));
    const bench = (pool ?? [])
      .filter((p) => !sidesOf.has(String(p.userId)))
      .map((p) => ({
        userId: String(p.userId),
        displayName: p.displayName,
        sides: [] as Array<"A" | "B">,
      }));
    return [...rows, ...bench];
  })();

  // Auto-open pickers
  const activeSheet: Sheet =
    sheet ??
    (live.needBatsman
      ? { kind: "batsman" }
      : live.needBowler
        ? { kind: "bowler" }
        : live.needRetire
          ? { kind: "retire" }
          : null);
  const retireForced = !sheet && live.needRetire;
  const retiree =
    activeSheet?.kind === "retire"
      ? retireForced
        ? live.striker
        : [live.striker, live.nonStriker].find(
            (p) => p && String(p.userId) === retireTarget,
          ) ?? live.striker
      : null;

  return (
    <TestClockProvider
      clock={state.clock}
      role="scorer"
      matchId={matchId}
      onPause={
        token
          ? () => pauseClock({ token, matchId })
          : undefined
      }
      onResume={
        token
          ? () => resumeClock({ token, matchId })
          : undefined
      }
      onKeepPlaying={
        token
          ? () => keepPlayingAfterTime({ token, matchId })
          : undefined
      }
      onEndMatch={
        token
          ? () =>
              tap("end", async () => {
                await endMatchNow({ token, matchId });
              })
          : undefined
      }
      suppressTimeUp={confirmEndInnings}
    >
    <div className="flex min-h-dvh flex-col bg-bg">
      <header
        className={cn(
          "px-4 pb-5 pt-[calc(var(--safe-top)+1rem)] text-bg",
          formatBg(formatKind({ format: state.ruleSnapshot.format, individuals: ind })),
        )}
      >
        <div className="flex items-center justify-between">
          {/* Negative margins keep the 44px hit areas from growing the header. */}
          <Link
            href="/home"
            className="-my-1 -ml-3 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-bg/70 active:bg-white/10 hover:bg-white/10"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          {canSwitchFormat ? (
            <button
              type="button"
              disabled={busy}
              onClick={openSwitchFormat}
              className="-my-1 inline-flex min-h-11 min-w-0 items-center gap-1 rounded-lg px-1 text-[13px] font-medium text-bg/70 active:bg-white/10"
            >
              <span className="truncate">
                Innings 1{isTest ? " of 4" : ""} · {battingName}
              </span>
              <ChevronDown aria-hidden className="h-4 w-4 shrink-0" />
            </button>
          ) : (
          <p className="min-w-0 truncate px-1 text-[13px] font-medium text-bg/70">
            {ind ? (
              <>
                Individuals ·{" "}
                {ind.oversEach !== undefined
                  ? `${ind.oversEach} ${ind.oversEach === 1 ? "over" : "overs"} each`
                  : "Unlimited"}
              </>
            ) : (
              <>
                Innings {live.inningsNo}
                {isTest ? " of 4" : ""} · {battingName}
                {isFollowOnInnings ? " · follow-on" : ""}
              </>
            )}
          </p>
          )}
          <div className="flex shrink-0 items-center gap-0.5">
            {/* Late arrivals are the norm — squads stay editable mid-match.
                Labelled, not a bare icon: nobody guessed what it did. */}
            <button
              type="button"
              onClick={openSquad}
              className="-my-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold uppercase tracking-wide text-bg/70 active:bg-white/10 hover:bg-white/10"
            >
              <Users className="h-4 w-4" />
              Players
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmEndInnings(true)}
              className="-my-1 -mr-1 inline-flex min-h-11 items-center rounded-lg px-2 text-[11px] font-semibold uppercase tracking-wide text-bg/70 active:bg-white/10 hover:bg-white/10"
            >
              {declareMode ? "Declare" : "End"}
            </button>
          </div>
        </div>
        <TestClockLine />

        <div className="mt-1 text-center">
          {/* Score and overs sit side by side, both big — the two things a
              scorer glances at mid-over shouldn't need separate looks. Overs
              used to be a small caption below the score; now it's a stat in
              its own right, the same "big number, small label" pattern used
              everywhere else in the app. */}
          {ind ? (
            // Individuals: the batter's own score is the score. The total of
            // everyone's runs means nothing here.
            <div className="flex items-end justify-center gap-4">
              <p
                className={cn(
                  "tabular text-[4.25rem] font-semibold leading-none tracking-tight transition",
                  pulse ? "scale-[1.03] text-accent" : "text-bg",
                )}
              >
                {live.figures.striker?.runs ?? 0}
              </p>
              <div className="pb-1 text-left">
                <p className="tabular text-[2.25rem] font-semibold leading-none text-bg">
                  {live.strikerQuota
                    ? `${live.strikerQuota.faced}/${live.strikerQuota.cap}`
                    : (live.figures.striker?.balls ?? 0)}
                </p>
                <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-bg/70">
                  Balls
                </p>
              </div>
            </div>
          ) : (
          <div className="flex items-end justify-center gap-4">
            <p
              className={cn(
                "tabular text-[4.25rem] font-semibold leading-none tracking-tight transition",
                pulse ? "scale-[1.03] text-accent" : "text-bg",
              )}
            >
              {live.totalRuns}
              <span className="text-bg/70">/</span>
              {live.wickets}
            </p>
            <div className="pb-1 text-left">
              <p className="tabular text-[2.25rem] font-semibold leading-none text-bg">
                {live.oversText}
              </p>
              <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-bg/70">
                Overs
              </p>
            </div>
          </div>
          )}
          {ind ? (
            (() => {
              const top = ind.standings[0];
              return top && top.points > 0 ? (
                <p className="tabular mt-2 truncate text-[13px] text-bg/70">
                  Top · <span className="font-semibold text-accent">{top.displayName}</span>{" "}
                  {top.points} pts
                </p>
              ) : null;
            })()
          ) : live.runRate > 0 || live.potBalls > 0 ? (
            <p className="tabular mt-2 text-[13px] text-bg/70">
              {live.runRate > 0 ? `RR ${live.runRate.toFixed(1)}` : null}
              {/* Spare balls left behind by batters out inside their quota —
                  the thing that decides whether anyone has to retire. */}
              {live.potBalls > 0 ? (
                <span className="font-semibold text-accent">
                  {live.runRate > 0 ? " · " : ""}
                  {live.potBalls} spare
                </span>
              ) : null}
            </p>
          ) : null}
          {board?.kind === "target" ? (
            <p className="tabular mt-1.5 inline-block rounded-full bg-accent/15 px-3 py-1 text-[13px] font-medium text-accent">
              {matchBoardLabel(board)}
              {!isTest && live.requiredRunRate != null
                ? ` · ${live.requiredRunRate.toFixed(1)}/ov`
                : ""}
            </p>
          ) : board ? (
            <p className="tabular mt-1.5 inline-block rounded-full bg-white/10 px-3 py-1 text-[13px] font-medium text-bg/70">
              {matchBoardLabel(board)}
            </p>
          ) : null}
        </div>

        <div
          className={cn(
            "mt-4 grid gap-2 text-center text-[11px]",
            oneBatter ? "grid-cols-2" : "grid-cols-3",
          )}
        >
          {/* Gold fill marks who is facing — readable at a glance mid-over */}
          {/* Gold ring and label mark who is facing; the fill stays neutral so
              it reads the same on every format colour. */}
          <div className="flex flex-col rounded-2xl bg-white/[0.05] px-2 py-2 ring-1 ring-accent/60">
            <p className="font-semibold uppercase tracking-wide text-accent">
              {lastMan ? "Last man" : solo ? "Batting" : "On strike"}
            </p>
            <p
              className="mt-0.5 line-clamp-2 text-[15px] font-semibold text-bg [overflow-wrap:anywhere]"
              title={live.striker?.displayName ?? undefined}
            >
              {live.striker?.displayName ?? "—"}
              {oneBatter ? null : <span className="text-accent">*</span>}
            </p>
            {live.figures.striker ? (
              <p className="tabular mt-0.5 text-[13px] text-bg/70">
                {live.figures.striker.runs}({live.figures.striker.balls})
                {live.strikerQuota &&
                live.strikerQuota.faced >= live.strikerQuota.cap ? (
                  <span className="font-semibold text-accent">
                    {" "}
                    · {live.strikerQuota.faced}/{live.strikerQuota.cap}
                  </span>
                ) : null}
              </p>
            ) : null}
            {canChangeOpeners ? (
              <button
                type="button"
                disabled={busy}
                aria-label={solo ? "Change batter" : "Change striker"}
                onClick={() => setSheet({ kind: "opener", slot: "striker" })}
                className="mt-auto min-h-11 w-full pt-1 text-[13px] font-semibold text-accent"
              >
                Change
              </button>
            ) : null}
          </div>
          {oneBatter ? null : (
            <div className="flex flex-col rounded-2xl bg-white/[0.05] px-2 py-2">
              <p className="font-semibold uppercase tracking-wide text-bg/70">
                Non-striker
              </p>
              <p
                className="mt-0.5 line-clamp-2 text-[15px] font-semibold text-bg/70 [overflow-wrap:anywhere]"
                title={live.nonStriker?.displayName ?? undefined}
              >
                {live.nonStriker?.displayName ?? "—"}
              </p>
              {live.figures.nonStriker ? (
                <p className="tabular mt-0.5 text-[13px] text-bg/70">
                  {live.figures.nonStriker.runs}({live.figures.nonStriker.balls})
                  {live.nonStrikerQuota &&
                  live.nonStrikerQuota.faced >= live.nonStrikerQuota.cap ? (
                    <span className="font-semibold text-accent">
                      {" "}
                      · {live.nonStrikerQuota.faced}/{live.nonStrikerQuota.cap}
                    </span>
                  ) : null}
                </p>
              ) : null}
              {canChangeOpeners ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label="Change non-striker"
                  onClick={() => setSheet({ kind: "opener", slot: "non" })}
                  className="mt-auto min-h-11 w-full pt-1 text-[13px] font-semibold text-accent"
                >
                  Change
                </button>
              ) : null}
            </div>
          )}
          <div className="flex flex-col rounded-2xl bg-white/[0.05] px-2 py-2">
            <p className="font-semibold uppercase tracking-wide text-bg/70">
              Bowling
            </p>
            <p
              className="mt-0.5 line-clamp-2 text-[15px] font-semibold text-bg [overflow-wrap:anywhere]"
              title={live.bowler?.displayName ?? undefined}
            >
              {live.bowler?.displayName ?? "—"}
            </p>
            {live.figures.bowler ? (
              <p className="tabular mt-0.5 text-[13px] text-bg/70">
                {live.figures.bowler.wickets}-{live.figures.bowler.runs}
              </p>
            ) : null}
            {canChangeBowler ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setSheet({ kind: "bowler" })}
                className="mt-auto min-h-11 w-full pt-1 text-[13px] font-semibold text-accent"
              >
                Change
              </button>
            ) : null}
          </div>
        </div>

        <OverTracker
          current={live.currentOverBalls}
          prev={live.prevOverBalls}
          ballsPerOver={state.ruleSnapshot.ballsPerOver}
          pending={pendingBall}
        />
      </header>
      <TestClockStatus />

      {error ? (
        <div className="mx-4 mt-3 rounded-2xl border border-danger/20 bg-danger-soft px-4 py-2.5 text-[13px] text-danger">
          {error}
        </div>
      ) : null}

      <div className="flex flex-1 flex-col justify-end px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3">
        <div className="mb-1 flex min-h-11 items-center justify-between gap-3">
          <ConnectionChip sending={busy} />
          <button
            type="button"
            disabled={live.needBowler || live.needBatsman || busy}
            onClick={() => {
              setRetireTarget(live.striker ? String(live.striker.userId) : null);
              setSheet({ kind: "retire" });
            }}
            className="-mr-1 inline-flex min-h-11 shrink-0 items-center rounded-xl px-3 text-[13px] font-semibold text-muted disabled:opacity-30"
          >
            Retire batter
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {[0, 1, 2, 3, 4, 5, 6].map((n) => (
            <PadKey
              key={n}
              label={String(n)}
              emphasis={n === 4 || n === 6}
              disabled={locked}
              active={pulse === String(n)}
              onClick={() => sendRuns(n)}
            />
          ))}
          <PadKey
            label="WD"
            small
            disabled={locked}
            active={pulse === "wide"}
            onClick={() => setSheet({ kind: "extra", type: "wide" })}
          />
          <PadKey
            label="NB"
            small
            disabled={locked}
            active={pulse === "noball"}
            onClick={() => setSheet({ kind: "extra", type: "noball" })}
          />
          <PadKey
            label="BYE"
            small
            disabled={locked}
            onClick={() => setSheet({ kind: "extra", type: "bye" })}
          />
          <PadKey
            label="LB"
            small
            disabled={locked}
            onClick={() => setSheet({ kind: "extra", type: "legbye" })}
          />
          {/* Annotates the ball you just scored, like every other key on the
              pad describes what already happened. Nobody can call a drop
              before it happens, so there is nothing to arm ahead. */}
          <PadKey
            label={state.lastBallDrop ? "CD ✓" : "CD"}
            small
            emphasis
            armed={!!state.lastBallDrop}
            disabled={busy || live.lastBalls.length === 0}
            onClick={() => {
              setDropId(
                state.lastBallDrop ? String(state.lastBallDrop.byId) : null,
              );
              setSheet({ kind: "drop" });
            }}
          />
          <PadKey
            label="OUT"
            danger
            disabled={locked}
            active={pulse === "W"}
            className="col-span-2"
            onClick={() => {
              setWicketType("bowled");
              setFielderId(null);
              setPlayerOutId(live.striker ? String(live.striker.userId) : null);
              setSheet({ kind: "wicket" });
            }}
          />
          <PadKey
            label={<Undo2 className="h-5 w-5" />}
            disabled={busy || live.lastBalls.length === 0}
            active={pulse === "undo"}
            className="col-span-2"
            onClick={() =>
              tap("undo", async () => {
                if (!token) return;
                await undoLastBall({ token, matchId });
              })
            }
          />
        </div>
      </div>

      {activeSheet?.kind === "squad" ? (
        <SquadSheet
          individuals={!!ind}
          rows={squadRows}
          nameA={state.sideA.name}
          nameB={state.sideB.name}
          captainA={
            state.sideA.players[0]
              ? String(state.sideA.players[0].userId)
              : undefined
          }
          captainB={
            state.sideB.players[0]
              ? String(state.sideB.players[0].userId)
              : undefined
          }
          busyId={squadBusyId}
          error={squadError}
          guestBusy={guestBusy}
          poolReady={pool !== undefined}
          onAssign={assignSides}
          onAddGuest={addGuestPlayer}
          onDone={() => setSheet(null)}
        />
      ) : activeSheet ? (
        <div className="fixed inset-0 z-50 flex items-end bg-ink/30">
          <div className="max-h-[80dvh] w-full overflow-y-auto rounded-t-3xl bg-surface p-5 shadow-2xl safe-bottom">
            {activeSheet.kind === "extra" ? (
              <>
                <p className="text-[15px] font-semibold text-ink">
                  {activeSheet.type === "noball"
                    ? "No-ball"
                    : activeSheet.type === "wide"
                      ? "Wide"
                      : activeSheet.type === "bye"
                      ? "Byes"
                      : "Leg byes"}
                </p>
                {activeSheet.type === "noball" ? (
                  <p className="mt-1 text-[13px] text-muted">
                    No-ball is +1. Pick what they hit.
                  </p>
                ) : activeSheet.type === "wide" ? (
                  <p className="mt-1 text-[13px] text-muted">
                    Wide is +1. Pick the runs they ran.
                  </p>
                ) : null}
                <div
                  className={cn(
                    "mt-4 grid gap-2",
                    activeSheet.type === "noball" || activeSheet.type === "wide"
                      ? "grid-cols-3"
                      : "grid-cols-4",
                  )}
                >
                  {(activeSheet.type === "noball" || activeSheet.type === "wide"
                    ? [0, 1, 2, 3, 4, 6]
                    : [1, 2, 3, 4]
                  ).map((n) => (
                    <PadKey
                      key={n}
                      label={String(n)}
                      emphasis={
                        (activeSheet.type === "noball" ||
                          activeSheet.type === "wide") &&
                        (n === 4 || n === 6)
                      }
                      onClick={() =>
                        activeSheet.type === "noball"
                          ? sendNoBall(n)
                          : activeSheet.type === "wide"
                            ? sendWide(n)
                            : sendByeLb(activeSheet.type, n)
                      }
                    />
                  ))}
                </div>
                <Button
                  fullWidth
                  variant="ghost"
                  className="mt-4"
                  onClick={() => setSheet(null)}
                >
                  Cancel
                </Button>
              </>
            ) : null}

            {activeSheet.kind === "wicket" ? (
              <>
                <p className="text-[15px] font-semibold text-danger">Wicket</p>
                <p className="mt-3 text-[13px] font-medium text-muted">How out?</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {WICKET_TYPES.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        setWicketType(w.id);
                        setFielderId(null);
                      }}
                      className={cn(
                        "inline-flex min-h-11 items-center rounded-full border px-4 text-[13px] font-medium",
                        wicketType === w.id
                          ? "border-danger bg-danger-soft text-danger"
                          : "border-line text-muted",
                      )}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
                <p className="mt-4 text-[13px] font-medium text-muted">Who is out?</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {[live.striker, live.nonStriker].filter(Boolean).map((p) =>
                    p ? (
                      <button
                        key={p.userId}
                        type="button"
                        onClick={() => setPlayerOutId(String(p.userId))}
                        className={cn(
                          "min-h-11 rounded-2xl border px-3 py-3 text-[15px] font-medium active:scale-[0.98]",
                          playerOutId === String(p.userId)
                            ? "border-danger bg-danger-soft text-danger"
                            : "border-line text-ink",
                        )}
                      >
                        {p.displayName}
                        {!solo && live.striker && p.userId === live.striker.userId
                          ? " ·  on strike"
                          : ""}
                      </button>
                    ) : null,
                  )}
                </div>
                {needsFielder ? (
                  <>
                    <p className="mt-4 text-[13px] font-medium text-muted">
                      {wicketType === "stumped"
                        ? "Keeper"
                        : wicketType === "caught"
                          ? "Caught by"
                          : "Run out by"}
                      {fielderRequired ? "" : " (optional)"}
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      {fielderCandidates.map((p) => {
                        const selected = fielderId === String(p.userId);
                        return (
                          <button
                            key={p.userId}
                            type="button"
                            onClick={() => setFielderId(String(p.userId))}
                            className={cn(
                              "min-h-11 rounded-2xl border px-3 py-3 text-[15px] font-medium active:scale-[0.98]",
                              selected
                                ? "border-accent bg-accent-soft text-accent-deep"
                                : p.fromBattingSide
                                  ? "border-accent/40 bg-accent-soft text-accent-deep"
                                  : "border-line text-ink",
                            )}
                          >
                            {p.displayName}
                            {p.fromBattingSide ? (
                              <span className="ml-1.5 text-[11px] font-normal opacity-80">
                                bats
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null}
                <div className="mt-5 grid grid-cols-2 gap-2">
                  <Button variant="ghost" onClick={() => setSheet(null)}>
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    disabled={
                      !playerOutId || busy || (fielderRequired && !fielderId)
                    }
                    onClick={sendWicket}
                  >
                    Confirm out
                  </Button>
                </div>
              </>
            ) : null}

            {activeSheet.kind === "bowler" ? (
              <>
                <p className="text-[15px] font-semibold text-ink">
                  {midOverBowlerChange ? "Who finishes the over?" : "Next bowler"}
                </p>
                <p className="mt-1 text-[13px] text-muted">
                  {midOverBowlerChange
                    ? `Bowler went in to bat. ${ballsLeftInOver} ball${ballsLeftInOver === 1 ? "" : "s"} left.`
                    : "Over done — same bowler can’t bowl again."}
                </p>
                {noBowlerToFollow ? null : (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    {state.availableBowlers.map((p) => (
                      <button
                        key={p.userId}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          tap("bowl", async () => {
                            if (!token) return;
                            await setBowler({ token, matchId, bowlerId: p.userId });
                            setSheet(null);
                          })
                        }
                        className="min-h-11 rounded-2xl border border-line px-3 py-3.5 text-left text-[15px] font-medium text-ink active:scale-[0.98] active:border-accent active:bg-accent-soft"
                      >
                        {p.displayName}
                        <span className="tabular block text-[11px] font-normal text-faint">
                          {p.oversText} ov bowled
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {noBowlerToFollow ? (
                  <div className="mt-4 rounded-2xl border border-line bg-bg p-4">
                    <p className="text-[15px] font-semibold text-ink">
                      Nobody left to bowl
                    </p>
                    <p className="mt-1 text-[13px] text-muted">
                      Add a player, or undo the last ball.
                    </p>
                    <Button fullWidth className="mt-3" onClick={openSquad}>
                      Add a player
                    </Button>
                    <Button
                      fullWidth
                      variant="secondary"
                      className="mt-2"
                      disabled={busy || live.lastBalls.length === 0}
                      onClick={() =>
                        tap("undo", async () => {
                          if (!token) return;
                          await undoLastBall({ token, matchId });
                        })
                      }
                    >
                      Undo last ball
                    </Button>
                  </div>
                ) : null}
                {noBowlerToFollow ? null : (
                  <SquadEscapeHatch onOpen={openSquad} />
                )}
                {!live.needBowler ? (
                  <Button
                    variant="ghost"
                    fullWidth
                    className="mt-3"
                    onClick={() => setSheet(null)}
                  >
                    Cancel
                  </Button>
                ) : null}
              </>
            ) : null}

            {activeSheet.kind === "opener"
              ? (() => {
                  const slot = activeSheet.slot;
                  const here = slot === "striker" ? live.striker : live.nonStriker;
                  const other = slot === "striker" ? live.nonStriker : live.striker;
                  // The bowler (a common player) cannot bat as well.
                  const bowlerId = live.bowler ? String(live.bowler.userId) : null;
                  return (
                    <>
                      <p className="text-[15px] font-semibold text-ink">
                        {slot === "non" ? "Non-striker" : solo ? "Batting" : "On strike"}
                      </p>
                      <div className="mt-4 grid grid-cols-2 gap-2">
                        {battingPlayers
                          .filter((p) => String(p.userId) !== bowlerId)
                          .map((p) => {
                            const id = String(p.userId);
                            const isHere = !!here && String(here.userId) === id;
                            const isOther = !!other && String(other.userId) === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                disabled={busy}
                                aria-pressed={isHere}
                                onClick={() =>
                                  isHere
                                    ? setSheet(null)
                                    : tap("opener", async () => {
                                        if (!token) return;
                                        await changeOpener({
                                          token,
                                          matchId,
                                          slot,
                                          batsmanId: p.userId,
                                        });
                                        setSheet(null);
                                      })
                                }
                                className={cn(
                                  "min-h-11 rounded-2xl border px-3 py-3.5 text-left text-[15px] font-medium active:scale-[0.98]",
                                  isHere
                                    ? "border-accent bg-accent-soft text-accent-deep"
                                    : "border-line text-ink active:border-accent active:bg-accent-soft",
                                )}
                              >
                                <span className="flex items-center gap-1.5">
                                  <span className="min-w-0">{p.displayName}</span>
                                  {isOther ? (
                                    <span role="img" aria-label="Swap ends" className="shrink-0 text-muted">
                                      <ArrowLeftRight aria-hidden className="h-4 w-4" />
                                    </span>
                                  ) : null}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                      <Button
                        variant="ghost"
                        fullWidth
                        className="mt-3"
                        onClick={() => setSheet(null)}
                      >
                        Cancel
                      </Button>
                    </>
                  );
                })()
              : null}

            {activeSheet.kind === "format" ? (
              <>
                <p className="text-[15px] font-semibold text-ink">Switch format</p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {(["limited", "test"] as const).map((f) => (
                    <FormatTile
                      key={f}
                      compact
                      kind={f === "test" ? "test" : "odi"}
                      current={f === currentFormat}
                      selected={f === switchTo}
                      disabled={
                        f !== currentFormat &&
                        (f === "test"
                          ? minSwitchMinutes > MAX_TEST_MINUTES
                          : minOversPerPlayer === null)
                      }
                      onClick={() => setSwitchTo(f === currentFormat ? null : f)}
                    />
                  ))}
                </div>
                {switchTo === "test" ? (
                  <div className="mt-4">
                    <SettingRow label="Minutes">
                      <Stepper
                        value={shownSwitchMinutes}
                        decLabel="Fewer minutes"
                        incLabel="More minutes"
                        onDec={() =>
                          setSwitchMinutes(
                            Math.max(minSwitchMinutes, shownSwitchMinutes - 5),
                          )
                        }
                        onInc={() =>
                          setSwitchMinutes(
                            Math.min(MAX_TEST_MINUTES, shownSwitchMinutes + 5),
                          )
                        }
                      />
                    </SettingRow>
                  </div>
                ) : switchTo === "limited" ? (
                  <div className="mt-4">
                    <SettingRow label="Overs">
                      <Stepper
                        value={shownSwitchOvers}
                        decLabel="Fewer overs"
                        incLabel="More overs"
                        onDec={() =>
                          setSwitchOvers(
                            Math.max(minSwitchOvers, shownSwitchOvers - 1),
                          )
                        }
                        onInc={() =>
                          setSwitchOvers(Math.min(200, shownSwitchOvers + 1))
                        }
                      />
                    </SettingRow>
                  </div>
                ) : null}
                <div className="mt-5 grid grid-cols-2 gap-2">
                  <Button variant="ghost" onClick={() => setSheet(null)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={!switchTo || busy}
                    onClick={() =>
                      tap("switch", async () => {
                        if (!token || !switchTo) return;
                        await switchFormat(
                          switchTo === "test"
                            ? {
                                token,
                                matchId,
                                format: "test",
                                overs: switchDefaults.testOvers,
                                durationMinutes: shownSwitchMinutes,
                              }
                            : {
                                token,
                                matchId,
                                format: "limited",
                                overs: shownSwitchOvers,
                                oversPerPlayer: switchDefaults.oversPerPlayer,
                              },
                        );
                        setSheet(null);
                      })
                    }
                  >
                    Switch
                  </Button>
                </div>
              </>
            ) : null}

            {activeSheet.kind === "batsman" ? (
              <>
                <p className="text-[15px] font-semibold text-ink">Next batsman</p>
                {live.potBalls > 0 ? (
                  <p className="mt-1 text-[13px] text-muted">
                    {live.potBalls} spare {live.potBalls === 1 ? "ball" : "balls"}.
                    Anyone can bat them.
                  </p>
                ) : null}
                {noBatterToFollow ? null : (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    {state.availableBatsmen.map((p) => (
                      <button
                        key={p.userId}
                        type="button"
                        disabled={busy || !p.selectable}
                        onClick={() =>
                          tap("bat", async () => {
                            if (!token) return;
                            await setNextBatsman({
                              token,
                              matchId,
                              batsmanId: p.userId,
                            });
                            setSheet(null);
                          })
                        }
                        className={cn(
                          "min-h-11 rounded-2xl border px-3 py-3.5 text-left text-[15px] font-medium active:scale-[0.98]",
                          // Not selectable = own quota spent and no spare balls.
                          // Shown anyway so the squad reads whole, but visibly
                          // out of play rather than a tap that gets bounced.
                          !p.selectable
                            ? "border-line/60 bg-bg text-faint"
                            : cn(
                                "text-ink active:border-accent active:bg-accent-soft",
                                // Dashed + paper fill marks a returning retiree,
                                // so solid white cards read as the default pick.
                                p.retired
                                  ? "border-dashed border-line bg-bg"
                                  : "border-line bg-surface",
                              ),
                        )}
                      >
                        {p.displayName}
                        {!p.selectable ? (
                          <span className="tabular block text-[11px] font-normal text-faint">
                            Quota done · {p.runs}({p.balls})
                          </span>
                        ) : p.atCap ? (
                          <span className="tabular block text-[11px] font-semibold text-accent-deep">
                            Spare balls · {p.runs}({p.balls})
                          </span>
                        ) : p.retired ? (
                          <span className="tabular block text-[11px] font-semibold text-accent-deep">
                            Resume · {p.runs}({p.balls})
                          </span>
                        ) : (
                          <span className="tabular block text-[11px] font-normal text-faint">
                            {p.balls > 0 ? `${p.runs}(${p.balls})` : "Yet to bat"}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
                {noBatterToFollow ? (
                  <div className="mt-4 rounded-2xl border border-line bg-bg p-4">
                    <p className="text-[15px] font-semibold text-ink">
                      Nobody left to come in
                    </p>
                    <p className="mt-1 text-[13px] text-muted">
                      {lastWasRetire
                        ? "Add a player, or undo the retirement."
                        : "Add a player, or undo the last ball."}
                    </p>
                    <Button fullWidth className="mt-3" onClick={openSquad}>
                      Add a player
                    </Button>
                    <Button
                      fullWidth
                      variant="secondary"
                      className="mt-2"
                      disabled={busy || live.lastBalls.length === 0}
                      onClick={() =>
                        tap("undo", async () => {
                          if (!token) return;
                          await undoLastBall({ token, matchId });
                        })
                      }
                    >
                      {lastWasRetire ? "Undo the retirement" : "Undo last ball"}
                    </Button>
                  </div>
                ) : null}
                {noBatterToFollow ? null : (
                  <SquadEscapeHatch onOpen={openSquad} />
                )}
              </>
            ) : null}

            {activeSheet.kind === "retire" ? (
              <>
                <p className="text-[15px] font-semibold text-ink">
                  Retire batter
                </p>
                <p className="mt-1 text-[13px] text-muted">
                  {retireForced && live.strikerQuota
                    ? `${live.striker?.displayName ?? "Striker"} has faced ${
                        live.strikerQuota.cap
                      } balls. Next batter in.`
                    : "Not out, no wicket. Can bat again later."}
                </p>
                {!retireForced && live.potBalls > 0 ? (
                  <p className="mt-2 rounded-2xl border border-accent/25 bg-accent-soft px-3 py-2.5 text-[13px] text-accent-deep">
                    {live.potBalls} spare{" "}
                    {live.potBalls === 1 ? "ball" : "balls"} left. No need to retire.
                  </p>
                ) : null}
                {noBatterToFollow ? (
                  <p className="mt-3 rounded-2xl border border-danger/20 bg-danger-soft px-3 py-2.5 text-[13px] text-danger">
                    No one left to come in. Innings pauses.
                  </p>
                ) : null}
                {!retireForced ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {[live.striker, live.nonStriker].filter(Boolean).map((p) =>
                      p ? (
                        <button
                          key={p.userId}
                          type="button"
                          onClick={() => setRetireTarget(String(p.userId))}
                          className={cn(
                            "min-h-11 rounded-2xl border px-3 py-3 text-[15px] font-medium active:scale-[0.98]",
                            retireTarget === String(p.userId)
                              ? "border-accent bg-accent-soft text-accent-deep"
                              : "border-line text-ink",
                          )}
                        >
                          {p.displayName}
                        </button>
                      ) : null,
                    )}
                  </div>
                ) : null}
                <div className="mt-5 grid grid-cols-2 gap-2">
                  {!retireForced ? (
                    <Button variant="ghost" onClick={() => setSheet(null)}>
                      Cancel
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        tap("undo", async () => {
                          if (!token) return;
                          await undoLastBall({ token, matchId });
                        })
                      }
                    >
                      Undo last ball
                    </Button>
                  )}
                  <Button
                    disabled={busy || !retiree}
                    onClick={() =>
                      tap("retire", async () => {
                        if (!token || !retiree) return;
                        await retireBatsman({
                          token,
                          matchId,
                          batsmanId: retiree.userId,
                        });
                        setSheet(null);
                        setRetireTarget(null);
                      })
                    }
                  >
                    Retire
                  </Button>
                </div>
              </>
            ) : null}

            {activeSheet.kind === "drop" ? (
              <>
                <p className="text-[15px] font-semibold text-ink">
                  {state.lastBallDrop
                    ? `${state.lastBallDrop.byName} dropped it`
                    : "Who dropped it?"}
                </p>
                <p className="mt-1 text-[13px] text-muted">
                  {state.lastBallDrop
                    ? "Tap someone else to fix, or remove below."
                    : "Adds to the last ball. Score unchanged."}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {dropCandidates.map((p) => {
                    const selected = dropId === String(p.userId);
                    return (
                      <button
                        key={p.userId}
                        type="button"
                        onClick={() => {
                          setSheet(null);
                          void tap("CD", async () => {
                            if (!token) return;
                            await tagDrop({
                              token,
                              matchId,
                              droppedById: p.userId as Id<"users">,
                            });
                          });
                        }}
                        className={cn(
                          "min-h-11 rounded-2xl border px-3 py-3 text-[15px] font-medium active:scale-[0.98]",
                          selected
                            ? "border-accent bg-accent-soft text-accent-deep"
                            : p.fromBattingSide
                              ? "border-accent/40 bg-accent-soft text-accent-deep"
                              : "border-line text-ink",
                        )}
                      >
                        {p.displayName}
                        {p.fromBattingSide ? (
                          <span className="ml-1.5 text-[11px] font-normal opacity-80">
                            bats
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-5 grid grid-cols-2 gap-2">
                  {state.lastBallDrop ? (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setSheet(null);
                        setDropId(null);
                        void tap("CD", async () => {
                          if (!token) return;
                          await tagDrop({ token, matchId, clear: true });
                        });
                      }}
                    >
                      Remove drop
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDropId(null);
                      setSheet(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </>
            ) : null}

          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmEndInnings}
        title={
          ind
            ? "End the match now?"
            : declareMode
              ? "Declare the innings now?"
              : "End innings now?"
        }
        confirmLabel={ind ? "End match" : declareMode ? "Declare" : "End innings"}
        busy={busy}
        onConfirm={() => {
          setConfirmEndInnings(false);
          tap("end", async () => {
            if (!token) return;
            await endInnings({ token, matchId });
          });
        }}
        onCancel={() => setConfirmEndInnings(false)}
      />
      <TestClockOverlays />
    </div>
    </TestClockProvider>
  );
}

/**
 * The bowler and batsman pickers are deliberately undismissable — scoring can't
 * continue without a pick. But "we've run out of players" is exactly when a
 * late arrival gets added, so those sheets need a way through to the squads.
 * Closing the squad sheet drops back here with the new player in the list.
 */
function SquadEscapeHatch({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mt-4 min-h-11 w-full rounded-xl py-2 text-[13px] font-medium text-muted underline underline-offset-4"
    >
      Someone else here? Add a player
    </button>
  );
}

function PadKey({
  label,
  onClick,
  disabled,
  emphasis,
  danger,
  small,
  active,
  armed,
  className,
}: {
  label: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  emphasis?: boolean;
  danger?: boolean;
  small?: boolean;
  active?: boolean;
  // Distinct from `active` (a brief tap pulse): a persistent pending state —
  // used for CD once a culprit is picked, until the next ball consumes it.
  armed?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-16 items-center justify-center rounded-2xl border font-semibold shadow-card transition active:scale-[0.96] disabled:opacity-30 disabled:shadow-none",
        danger
          ? "border-danger/25 bg-danger-soft text-danger"
          : armed
            ? "border-accent bg-accent text-ink ring-2 ring-accent"
            : emphasis
              ? "border-accent/45 bg-accent-soft text-accent-deep"
              : "border-line bg-surface text-ink",
        small ? "text-[15px]" : "text-[22px]",
        active && "scale-[0.96] ring-2 ring-accent",
        className,
      )}
    >
      {label}
    </button>
  );
}

function Picker({
  label,
  players,
  selected,
  disabledIds,
  onSelect,
}: {
  label: string;
  players: Array<{ userId: Id<"users">; displayName: string }>;
  selected: string | null;
  disabledIds: string[];
  onSelect: (id: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-[13px] font-medium text-muted">{label}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {players.map((p) => {
          const id = String(p.userId);
          return (
            <button
              key={id}
              type="button"
              disabled={disabledIds.includes(id)}
              onClick={() => onSelect(id)}
              className={cn(
                "min-h-11 rounded-2xl border px-3 py-3 text-left text-[15px] font-medium active:scale-[0.98] disabled:opacity-30",
                selected === id
                  ? "border-accent bg-accent-soft text-accent-deep"
                  : "border-line text-ink",
              )}
            >
              {p.displayName}
            </button>
          );
        })}
      </div>
    </div>
  );
}
