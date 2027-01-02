"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useAuth } from "@/components/providers/AuthProvider";
import { CoinToss } from "@/components/match/CoinToss";
import { PlayerMultiSelect } from "@/components/match/PlayerMultiSelect";
import { type SideValue } from "@/components/match/SideChoice";
import { PlayerSideRow } from "@/components/match/PlayerSideRow";
import { Choice, SettingRow, Stepper } from "@/components/match/SettingRow";
import { usePlayableGrounds } from "@/components/ground/GroundChips";
import { FormatTile } from "@/components/match/FormatTile";
import type { FormatKind } from "@/lib/formatColor";
import {
  DEFAULT_TEST_MINUTES,
  MAX_TEST_MINUTES,
  MIN_TEST_MINUTES,
} from "@/convex/lib/clock";
import {
  getLastDurationMinutes,
  getLastOvers,
  getLastOversEach,
  getLastOversPerPlayer,
  setLastDurationMinutes,
  setLastFormat,
  setLastOvers,
  setLastOversEach,
  setLastOversPerPlayer,
  setLastPlay,
} from "@/lib/session";
import { MAX_OVERS_EACH, MIN_OVERS_EACH } from "@/convex/lib/rules";
import { balanceTeams } from "@/lib/autoTeams";
import { cn, errorMessage } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { NumberField } from "@/components/ui/NumberField";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ChevronDown, History, Shuffle, X } from "lucide-react";

type Step = "format" | "who" | "teams" | "start";
type Side = "A" | "B";
type Play = "teams" | "individuals";

function firstName(full: string) {
  return full.trim().split(/\s+/)[0] ?? full;
}

function whenLabel(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return sameDay
    ? `today ${time}`
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function NewMatchPage() {
  const { token, activeOrgId, features, featuresLive } = useAuth();
  const router = useRouter();
  const pool = useQuery(
    api.players.listOrgPlayers,
    token && activeOrgId ? { token, orgId: activeOrgId } : "skip",
  );
  const grounds = usePlayableGrounds();
  const [groundId, setGroundId] = useState<Id<"grounds"> | null>(null);
  const chosenGround =
    grounds.find((g) => g._id === groundId) ??
    grounds.find((g) => g.isHome) ??
    null;
  // The community's last friendly of each format: the tiles show its
  // settings and the picked format starts from them.
  const last = useQuery(
    api.matches.lastSettings,
    token && activeOrgId ? { token, orgId: activeOrgId } : "skip",
  );
  // Player level for the team split — the same all-round board the Players
  // tab ranks on, so the teams it builds match what everyone can already see.
  const board = useQuery(
    api.stats.leaderboard,
    token && activeOrgId
      ? { token, orgId: activeOrgId, includeVisitorsAndJuniors: true }
      : "skip",
  );
  const createMatch = useMutation(api.matches.create);
  const setBattingFirst = useMutation(api.scoring.setBattingFirst);
  const startInnings = useMutation(api.scoring.startInnings);
  const addGuest = useMutation(api.players.addGuest);

  const [step, setStep] = useState<Step>("format");
  const [available, setAvailable] = useState<string[]>([]);
  const [nameA, setNameA] = useState("");
  const [nameB, setNameB] = useState("");
  const [teamA, setTeamA] = useState<string[]>([]);
  const [teamB, setTeamB] = useState<string[]>([]);
  const [common, setCommon] = useState<string[]>([]);
  // Rows keep this order while the scorer moves players, so a row never jumps
  // from under a thumb.
  const [rowOrder, setRowOrder] = useState<string[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tossOpen, setTossOpen] = useState(false);
  const [battingSide, setBattingSide] = useState<Side | null>(null);
  const [striker, setStriker] = useState<string | null>(null);
  const [nonStriker, setNonStriker] = useState<string | null>(null);
  const [bowler, setBowler] = useState<string | null>(null);
  const [openPick, setOpenPick] = useState<"striker" | "non" | "bowler" | null>(
    null,
  );
  // Both come from the format picker, the first screen.
  const [format, setFormat] = useState<"limited" | "test">("limited");
  const [overs, setOvers] = useState(() => getLastOvers("limited"));
  const [oversPerPlayer, setOversPerPlayer] = useState(() =>
    getLastOversPerPlayer(),
  );
  const [durationMinutes, setDurationMinutes] = useState(() =>
    getLastDurationMinutes(),
  );
  const [battingMode, setBattingMode] = useState<"double" | "single">("double");
  // Teams or Individuals. Individuals skips the Teams step and the toss: one
  // list, in batting order, and a first bowler.
  const [play, setPlay] = useState<Play>("teams");
  /** Individuals overs each. 0 = Unlimited (bat till out or retired). */
  const [oversEach, setOversEach] = useState(() => getLastOversEach());
  const [order, setOrder] = useState<string[]>([]);
  // Gully default: the last batter bats on alone. Off = proper cricket.
  const [lastBatsmanAlone, setLastBatsmanAlone] = useState(true);
  const [busy, setBusy] = useState(false);
  const [guestBusy, setGuestBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const players = useMemo(() => pool ?? [], [pool]);

  // Test matches off: no format choice, every match is limited overs. A phone
  // that last scored a Test starts from limited-overs settings instead. Both
  // this and the defaults below wait for the live switches: a cached one can
  // read Test matches as off when it is on.
  const testsOn = features.testMatches;
  useEffect(() => {
    if (!featuresLive || testsOn || format !== "test") return;
    setFormat("limited");
    setOvers(getLastOvers("limited"));
  }, [featuresLive, testsOn, format]);
  // Individuals off: every match is teams.
  const individualsOn = features.individuals;
  const individuals = individualsOn && play === "individuals";
  useEffect(() => {
    if (!featuresLive || individualsOn || play !== "individuals") return;
    setPlay("teams");
  }, [featuresLive, individualsOn, play]);

  // Reuse offers the last friendly of the same kind: teams (ODI or Test,
  // whichever was later) or Individuals.
  const lastTeams =
    last?.odi && last?.test
      ? last.odi.createdAt > last.test.createdAt
        ? last.odi
        : last.test
      : (last?.odi ?? last?.test);
  const lastMatchId = individuals ? last?.individuals?.matchId : lastTeams?.matchId;
  const lastMatch = useQuery(
    api.matches.get,
    token && lastMatchId ? { token, matchId: lastMatchId } : "skip",
  );

  // Each format starts from the community's last match of that format, so
  // every phone starts the same. The values saved on this phone only cover a
  // format the community has not played yet.
  const oversPerPlayerOk = (n: number | undefined): n is number =>
    n !== undefined && Number.isInteger(n) && n >= 2 && n <= 20 && n % 2 === 0;
  const lastOdiOvers = last?.odi?.overs ?? getLastOvers("limited");
  const lastTestMinutes = (() => {
    const mins = last?.test?.minutes;
    return mins !== undefined &&
      Number.isInteger(mins) &&
      mins >= MIN_TEST_MINUTES &&
      mins <= MAX_TEST_MINUTES
      ? mins
      : last?.test
        ? DEFAULT_TEST_MINUTES
        : getLastDurationMinutes();
  })();
  const lastOversEach = last?.individuals
    ? (last.individuals.oversEach ?? 0)
    : getLastOversEach();

  function applyDefaults(kind: FormatKind) {
    if (kind === "individuals") {
      setOversEach(lastOversEach);
      return;
    }
    const src = kind === "test" ? last?.test : last?.odi;
    setOvers(src?.overs ?? getLastOvers(kind === "test" ? "test" : "limited"));
    if (kind === "test") {
      setDurationMinutes(lastTestMinutes);
    } else {
      const opp = last?.odi?.oversPerPlayer;
      setOversPerPlayer(oversPerPlayerOk(opp) ? opp : getLastOversPerPlayer());
    }
    setBattingMode(src?.battingMode ?? "double");
    setLastBatsmanAlone(src?.lastBatsmanAlone ?? true);
  }

  const kind: FormatKind = individuals
    ? "individuals"
    : format === "test"
      ? "test"
      : "odi";
  // The defaults may land after the pick on a slow signal. The scorer's own
  // changes (opening the settings) win over them.
  const defaultsApplied = useRef(false);
  useEffect(() => {
    if (defaultsApplied.current || last === undefined || step === "format") return;
    defaultsApplied.current = true;
    applyDefaults(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last, step]);

  /** The format tiles on offer, in their fixed order. */
  const kinds: FormatKind[] = [
    "odi",
    ...(testsOn ? (["test"] as const) : []),
    ...(individualsOn ? (["individuals"] as const) : []),
  ];
  // Only ODI on offer: no question to ask, the flow starts at Who's here?
  const onlyOdi = kinds.length === 1;
  const baseStep: Step = onlyOdi ? "who" : "format";

  const nameOf = useMemo(() => {
    const m = new Map(players.map((p) => [String(p.userId), p.displayName]));
    return (id: string) => m.get(id) ?? "Player";
  }, [players]);

  const levelOf = useMemo(() => {
    const points = new Map(
      (board?.allRound ?? []).map((r) => [String(r.userId), r.points]),
    );
    return (id: string) => ({
      points: points.get(id) ?? 0,
      displayName: nameOf(id),
    });
  }, [board, nameOf]);
  // Undefined = the board is still loading. Forming teams then would rank
  // everyone at zero and split the field alphabetically, which looks balanced
  // and isn't — so the button waits.
  const levelsReady = board !== undefined;

  const countA = teamA.length + common.length;
  const countB = teamB.length + common.length;
  // Everyone on Both would be one team playing itself.
  const ready = countA >= 2 && countB >= 2 && teamA.length + teamB.length > 0;

  // ── Step history ──
  // The steps are useState on one route, so a system back gesture would unmount
  // the page and wipe the draft. Each step forward pushes a history entry and
  // popstate walks the flow back instead of leaving it.
  const depthRef = useRef(0);
  const leavingRef = useRef(false);
  const stepAt = useRef(0);
  // Back and forward skip the buttons, so each step entry re-checks the teams.
  const reconcileRef = useRef<() => boolean>(() => true);
  // Where the flow starts: the format picker, or Who's here? when it skips.
  const baseStepRef = useRef<Step>(baseStep);
  baseStepRef.current = baseStep;

  useEffect(() => {
    // A reload keeps the browser's entries for this flow but not the draft.
    depthRef.current =
      (window.history.state as { boundaryDepth?: number } | null)
        ?.boundaryDepth ?? 0;
    const onPop = (e: PopStateEvent) => {
      if (leavingRef.current) return;
      const state = e.state as {
        boundaryStep?: Step;
        boundaryDepth?: number;
      } | null;
      depthRef.current = state?.boundaryDepth ?? 0;
      const next = state?.boundaryStep ?? baseStepRef.current;
      setTossOpen(false);
      setStep(
        (next === "teams" || next === "start") && !reconcileRef.current()
          ? "who"
          : next,
      );
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function enterStep(next: Step) {
    stepAt.current = Date.now();
    depthRef.current += 1;
    // Keep Next's own history state on the entry — only add our step marker.
    window.history.pushState(
      {
        ...window.history.state,
        boundaryStep: next,
        boundaryDepth: depthRef.current,
      },
      "",
    );
    setStep(next);
  }

  function goBack() {
    if (step === baseStep) return;
    // No entry of ours to go back to (the picker was skipped on cached
    // switches that the live ones overturned): step back in place.
    if (depthRef.current > 0) window.history.back();
    else setStep(baseStep);
  }

  /** One tap on a tile: that format, straight on to Who's here? */
  function pickFormat(next: FormatKind) {
    if (tooSoon()) return;
    setPlay(next === "individuals" ? "individuals" : "teams");
    setFormat(next === "test" ? "test" : "limited");
    applyDefaults(next);
    defaultsApplied.current = last !== undefined;
    enterStep("who");
  }

  // Only ODI on offer: skip the picker. Cached switches are enough here;
  // goBack copes if the live ones bring a second format.
  useEffect(() => {
    if (!onlyOdi || step !== "format") return;
    setPlay("teams");
    setFormat("limited");
    applyDefaults("odi");
    defaultsApplied.current = last !== undefined;
    setStep("who");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyOdi, step]);

  /** Drop our step entries so back from the score pad leaves the create flow. */
  async function dropStepEntries() {
    if (depthRef.current === 0) return;
    const depth = depthRef.current;
    depthRef.current = 0;
    leavingRef.current = true;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => finish(), 300);
      function finish() {
        window.removeEventListener("popstate", finish);
        clearTimeout(timer);
        resolve();
      }
      window.addEventListener("popstate", finish);
      window.history.go(-depth);
    });
  }

  // Openers must stay on the teams as they are now, whichever way the scorer
  // came back to this screen.
  useEffect(() => {
    if (!battingSide) return;
    const batting = rosterOf(battingSide);
    const bowling = rosterOf(battingSide === "A" ? "B" : "A");
    const valid =
      !!striker &&
      batting.includes(striker) &&
      (solo ? true : !!nonStriker && batting.includes(nonStriker)) &&
      !!bowler &&
      bowling.includes(bowler) &&
      bowler !== striker &&
      bowler !== nonStriker;
    if (!valid) fillOpeners(battingSide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamA, teamB, common, battingSide, battingMode]);

  function toggleAvailable(userId: string) {
    setAvailable((list) =>
      list.includes(userId)
        ? list.filter((id) => id !== userId)
        : [...list, userId],
    );
  }

  async function handleAddGuest(name: string, phone: string) {
    if (!token || !activeOrgId) return;
    setGuestBusy(true);
    setError(null);
    try {
      const res = await addGuest({
        token,
        orgId: activeOrgId,
        name,
        phone: phone || undefined,
      });
      setAvailable((list) =>
        list.includes(res.userId) ? list : [...list, res.userId],
      );
    } catch (e) {
      setError(errorMessage(e, "Could not add player"));
    } finally {
      setGuestBusy(false);
    }
  }

  function autoTeamName(captainId: string | undefined) {
    return captainId ? `Team ${firstName(nameOf(captainId))}`.slice(0, 30) : "";
  }

  /**
   * Index 0 of a side is its captain — the backend derives the team name from
   * them. So every roster change goes through here, which keeps an untouched
   * name following the captain and leaves a typed-in name alone.
   */
  function applyTeam(side: Side, next: string[]) {
    const prev = side === "A" ? teamA : teamB;
    const name = side === "A" ? nameA : nameB;
    const setTeam = side === "A" ? setTeamA : setTeamB;
    const setName = side === "A" ? setNameA : setNameB;
    setTeam(next);
    if (!name || name === autoTeamName(prev[0])) setName(autoTeamName(next[0]));
  }

  /**
   * Teams open already split by rank. Coming back after a change keeps every
   * move the scorer made: someone who left drops out, and someone new joins the
   * smaller team.
   */
  function reconcileTeams(): boolean {
    if (available.length === 0) return false;
    const here = new Set(available);
    const keptA = teamA.filter((id) => here.has(id));
    const keptB = teamB.filter((id) => here.has(id));
    const keptCommon = common.filter((id) => here.has(id));
    const placed = new Set([...keptA, ...keptB, ...keptCommon]);
    let nextA = keptA;
    let nextB = keptB;
    let nextCommon = keptCommon;
    if (placed.size === 0) {
      const split = balanceTeams(available, levelOf);
      nextA = split.teamA;
      nextB = split.teamB;
      nextCommon = split.common;
    } else {
      const newcomers = available.filter((id) => !placed.has(id));
      for (const id of newcomers) {
        if (nextA.length <= nextB.length) nextA = [...nextA, id];
        else nextB = [...nextB, id];
      }
      // The odd player plays both, the same as on a fresh split.
      const last = newcomers[newcomers.length - 1];
      if (last && nextCommon.length === 0 && available.length % 2 === 1) {
        nextA = nextA.filter((id) => id !== last);
        nextB = nextB.filter((id) => id !== last);
        nextCommon = [last];
      }
    }
    applyTeam("A", nextA);
    applyTeam("B", nextB);
    setCommon(nextCommon);
    setRowOrder([...nextA, ...nextCommon, ...nextB]);
    return true;
  }
  /**
   * Individuals: the batting order is the picks in the order they were
   * tapped. Coming back keeps the order: someone who left drops out, someone
   * new bats last.
   */
  function reconcileOrder(): boolean {
    if (available.length < 2) return false;
    const here = new Set(available);
    const kept = order.filter((id) => here.has(id));
    const next = [...kept, ...available.filter((id) => !kept.includes(id))];
    setOrder(next);
    if (!bowler || bowler === next[0] || !here.has(bowler)) {
      setBowler(next[1] ?? null);
    }
    return true;
  }
  reconcileRef.current = individuals ? reconcileOrder : reconcileTeams;

  /** One tap, one step: a double tap must not fall through to the next screen. */
  const tooSoon = () => Date.now() - stepAt.current < 400;

  function goToTeams() {
    if (tooSoon()) return;
    if (individuals) {
      if (reconcileOrder()) enterStep("start");
      return;
    }
    if (reconcileTeams()) enterStep("teams");
  }

  /** Individuals: this player bats first. */
  function batFirst(id: string) {
    const next = [id, ...order.filter((x) => x !== id)];
    setOrder(next);
    if (bowler === id) setBowler(next[1] ?? null);
  }

  function shuffleOrder() {
    const next = order.slice();
    for (let i = next.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [next[i], next[j]] = [next[j], next[i]];
    }
    setOrder(next);
    if (!bowler || bowler === next[0]) setBowler(next[1] ?? null);
  }

  function sideOf(id: string): SideValue {
    if (common.includes(id)) return "both";
    if (teamA.includes(id)) return "A";
    if (teamB.includes(id)) return "B";
    return null;
  }

  function moveTo(id: string, next: Exclude<SideValue, null>) {
    applyTeam(
      "A",
      next === "A"
        ? [...teamA.filter((x) => x !== id), id]
        : teamA.filter((x) => x !== id),
    );
    applyTeam(
      "B",
      next === "B"
        ? [...teamB.filter((x) => x !== id), id]
        : teamB.filter((x) => x !== id),
    );
    setCommon((l) =>
      next === "both" ? [...l.filter((x) => x !== id), id] : l.filter((x) => x !== id),
    );
  }

  function makeCaptain(id: string) {
    if (teamA.includes(id)) applyTeam("A", [id, ...teamA.filter((x) => x !== id)]);
    if (teamB.includes(id)) applyTeam("B", [id, ...teamB.filter((x) => x !== id)]);
  }

  function enterStart() {
    if (tooSoon()) return;
    setOpenPick(null);
    enterStep("start");
  }

  const solo = battingMode === "single";
  const rosterOf = (side: Side) =>
    side === "A" ? [...teamA, ...common] : [...teamB, ...common];

  /** Openers filled in, so a scorer only touches them to change them. */
  function pickBattingSide(side: Side) {
    if (side === battingSide) return;
    fillOpeners(side);
  }

  function fillOpeners(side: Side) {
    const batting = rosterOf(side);
    const first = batting[0] ?? null;
    const second = solo ? null : (batting[1] ?? null);
    setBattingSide(side);
    setStriker(first);
    setNonStriker(second);
    setBowler(
      rosterOf(side === "A" ? "B" : "A").find(
        (id) => id !== first && id !== second,
      ) ?? null,
    );
    setOpenPick(null);
  }

  function reuseLastTeams() {
    if (!lastMatch || !pool || tooSoon()) return;
    // Someone who has left the community cannot play again.
    const inCommunity = new Set(pool.map((p) => String(p.userId)));
    if (individuals) {
      // Same players, same batting order; no teams to carry.
      const ids = lastMatch.sideAPlayers
        .map((p) => String(p.userId))
        .filter((id) => inCommunity.has(id));
      if (ids.length < 2) return;
      setAvailable(ids);
      setOrder(ids);
      setBowler(ids[1] ?? null);
      enterStart();
      return;
    }
    const sideA = lastMatch.sideAPlayers
      .map((p) => String(p.userId))
      .filter((id) => inCommunity.has(id));
    const sideB = lastMatch.sideBPlayers
      .map((p) => String(p.userId))
      .filter((id) => inCommunity.has(id));
    const inBoth = sideA.filter((id) => sideB.includes(id));
    const restA = sideA.filter((id) => !inBoth.includes(id));
    const restB = sideB.filter((id) => !inBoth.includes(id));
    // onStart submits sideAPlayerIds = [...teamA, ...common], so a captain who
    // is now a common player only stays index-0 for a side whose exclusive
    // roster (restA/restB) is empty — sort them to the front of common so
    // that case (and only that case) preserves the old captain.
    const captainA = sideA[0];
    const captainB = sideB[0];
    const orderedCommon = [...inBoth].sort((a, b) => {
      const rank = (id: string) =>
        (restA.length === 0 && id === captainA) ||
        (restB.length === 0 && id === captainB)
          ? 0
          : 1;
      return rank(a) - rank(b);
    });
    setCommon(orderedCommon);
    setTeamA(restA);
    setTeamB(restB);
    setAvailable(Array.from(new Set([...sideA, ...sideB])));
    setRowOrder([...restA, ...orderedCommon, ...restB]);
    // A name that was only ever the captain's is left blank so it follows a new
    // captain (the backend re-derives it); a typed-in name carries over as-is.
    // If it comes back blank, seed it from whoever actually leads the reused
    // roster now (captain if their side kept them, else the new index 0) so
    // the two side cards aren't both unlabeled "Team A" / "Team B".
    const carry = (
      stored: string,
      captain: { displayName: string } | undefined,
    ) => {
      const derived = captain
        ? `Team ${firstName(captain.displayName)}`.slice(0, 30)
        : "";
      return stored === derived ? "" : stored;
    };
    const nextCaptainA = restA[0] ?? orderedCommon[0];
    const nextCaptainB = restB[0] ?? orderedCommon[0];
    setNameA(
      carry(lastMatch.sideAName, lastMatch.sideAPlayers[0]) ||
        autoTeamName(nextCaptainA),
    );
    setNameB(
      carry(lastMatch.sideBName, lastMatch.sideBPlayers[0]) ||
        autoTeamName(nextCaptainB),
    );
    enterStart();
  }

  async function onStartIndividuals() {
    if (!token || !activeOrgId || order.length < 2 || !bowler) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createMatch({
        token,
        orgId: activeOrgId,
        play: "individuals",
        sideAPlayerIds: order as Id<"users">[],
        sideBPlayerIds: [],
        overs: 1,
        ...(oversEach > 0 ? { oversEach } : {}),
        ...(chosenGround ? { groundId: chosenGround._id } : {}),
      });
      setLastPlay("individuals");
      setLastOversEach(oversEach);
      try {
        await startInnings({
          token,
          matchId: res.matchId,
          strikerId: order[0] as Id<"users">,
          openingBowlerId: bowler as Id<"users">,
        });
      } catch {
        // Handled by the score page.
      }
      await dropStepEntries();
      router.replace(`/matches/${res.matchId}/score`);
    } catch (e) {
      leavingRef.current = false;
      setError(errorMessage(e, "Could not start match"));
      setBusy(false);
    }
  }

  async function onStart() {
    if (!token || !activeOrgId || !battingSide || !striker || !bowler) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createMatch({
        token,
        orgId: activeOrgId,
        sideAName: nameA || undefined,
        sideBName: nameB || undefined,
        sideAPlayerIds: [...teamA, ...common] as Id<"users">[],
        sideBPlayerIds: [...teamB, ...common] as Id<"users">[],
        overs: Math.min(200, Math.max(1, overs)),
        battingMode,
        format,
        oversPerPlayer: format === "limited" ? oversPerPlayer : undefined,
        lastBatsmanAlone,
        durationMinutes:
          format === "test"
            ? Math.min(
                MAX_TEST_MINUTES,
                Math.max(MIN_TEST_MINUTES, durationMinutes),
              )
            : undefined,
        ...(chosenGround ? { groundId: chosenGround._id } : {}),
      });
      setLastPlay("teams");
      setLastOvers(Math.min(200, Math.max(1, overs)), format);
      setLastFormat(format);
      if (format === "limited") setLastOversPerPlayer(oversPerPlayer);
      if (format === "test")
        setLastDurationMinutes(
          Math.min(
            MAX_TEST_MINUTES,
            Math.max(MIN_TEST_MINUTES, durationMinutes),
          ),
        );
      // The match exists now. If either call fails, the score page asks for what
      // is still missing, so nothing is lost.
      try {
        await setBattingFirst({ token, matchId: res.matchId, side: battingSide });
        await startInnings({
          token,
          matchId: res.matchId,
          strikerId: striker as Id<"users">,
          nonStrikerId: solo ? undefined : (nonStriker as Id<"users">),
          openingBowlerId: bowler as Id<"users">,
        });
      } catch {
        // Handled by the score page.
      }
      await dropStepEntries();
      router.replace(`/matches/${res.matchId}/score`);
    } catch (e) {
      leavingRef.current = false;
      setError(errorMessage(e, "Could not start match"));
      setBusy(false);
    }
  }

  const header = (
    <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-bg/95 px-5 pb-3 pt-[calc(var(--safe-top)+1rem)] backdrop-blur">
      {step === baseStep ? (
        <Link
          href="/home"
          aria-label="Back"
          className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted active:bg-ink/[0.04]"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
      ) : (
        <button
          type="button"
          aria-label="Back"
          onClick={goBack}
          className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted active:bg-ink/[0.04]"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}
      <h1 className="text-xl font-semibold tracking-tight text-ink">
        {step === "who" ? "Who’s here?" : step === "teams" ? "Teams" : "Start"}
      </h1>
    </header>
  );

  const errorBanner = error ? (
    <p className="rounded-2xl border border-danger/20 bg-danger-soft px-4 py-3 text-[13px] text-danger">
      {error}
    </p>
  ) : null;

  const footer = (button: React.ReactNode) => (
    <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-5 pt-3 backdrop-blur">
      <div className="mx-auto max-w-md pb-3">{button}</div>
    </div>
  );

  // ── Screen 0: what are we playing ──
  if (step === "format") {
    // Only ODI on offer: the effect above moves straight on.
    if (onlyOdi) return <div className="min-h-dvh bg-bg" />;
    const notes: Record<FormatKind, string> | null =
      last === undefined
        ? null
        : {
            odi: `${lastOdiOvers} ov`,
            test: `${lastTestMinutes} min`,
            individuals:
              lastOversEach > 0 ? `${lastOversEach} ov each` : "Unlimited",
          };
    return (
      <div className="flex min-h-dvh flex-col bg-bg pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(var(--safe-top)+1rem)]">
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5">
          <Link
            href="/home"
            aria-label="Back"
            className="-ml-3 flex h-11 w-11 items-center justify-center rounded-xl text-muted active:bg-ink/[0.04]"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
            What are we playing?
          </h1>
          {/* Tiles sit low, in thumb reach; the question stays on top. */}
          <div className="mt-auto space-y-3 pt-6">
            {kinds.map((k) => (
              <FormatTile
                key={k}
                kind={k}
                note={notes?.[k]}
                onClick={() => pickFormat(k)}
              />
            ))}
          </div>
        </main>
      </div>
    );
  }

  // ── Screen 1: who's here ──
  if (step === "who") {
    const need = individuals ? 2 : 4;
    const enough = available.length >= need;
    // Reuse only offers a match of the same kind.
    const canReuse =
      !!lastMatch && !!pool && Boolean(lastMatch.individuals) === individuals;
    return (
      <div className="flex min-h-dvh flex-col bg-bg">
        {header}
        <main className="mx-auto w-full max-w-md flex-1 space-y-4 px-5 py-4 pb-32">
          {canReuse && lastMatch ? (
            <button
              type="button"
              onClick={reuseLastTeams}
              className="flex w-full items-center gap-3 rounded-2xl border border-accent/40 bg-accent-soft px-4 py-3.5 text-left active:scale-[0.98]"
            >
              <History className="h-5 w-5 shrink-0 text-accent-deep" />
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-accent-deep">
                  {individuals ? "Reuse last players" : "Reuse last teams"}
                </span>
                <span className="block truncate text-[13px] text-muted">
                  {individuals
                    ? `${lastMatch.sideAPlayers.length} players`
                    : `${lastMatch.sideAName} vs ${lastMatch.sideBName}`}{" "}
                  · {whenLabel(lastMatch.createdAt)}
                </span>
              </span>
            </button>
          ) : null}

          <section className="rounded-2xl border border-line bg-surface p-4">
            <PlayerMultiSelect
              players={players}
              selectedIds={available}
              otherSideIds={[]}
              onToggle={toggleAvailable}
              onAddGuest={handleAddGuest}
              addingGuest={guestBusy}
            />
          </section>
          {errorBanner}
        </main>
        {footer(
          <Button
            type="button"
            fullWidth
            size="lg"
            disabled={!enough || (!individuals && !levelsReady)}
            onClick={goToTeams}
          >
            {!enough
              ? `Pick at least ${need}`
              : individuals || levelsReady
                ? `Next · ${available.length} playing`
                : "Loading…"}
          </Button>,
        )}
      </div>
    );
  }

  // ── Screen 2: teams, already split ──
  if (step === "teams") {
    const captainA = teamA[0] ?? common[0];
    const captainB = teamB[0] ?? common[0];
    const rows = [
      ...rowOrder,
      ...available.filter((id) => !rowOrder.includes(id)),
    ].filter((id) => sideOf(id) !== null);
    return (
      <div className="flex min-h-dvh flex-col bg-bg">
        {header}
        <main className="mx-auto w-full max-w-md flex-1 space-y-3 px-5 py-4 pb-32">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { side: "A", name: nameA, setName: setNameA, count: countA },
                { side: "B", name: nameB, setName: setNameB, count: countB },
              ] as const
            ).map(({ side, name, setName, count }) => (
              <label
                key={side}
                className="flex min-h-11 min-w-0 items-center gap-2 rounded-2xl border border-line bg-surface px-3"
              >
                <span className="shrink-0 text-[13px] font-semibold text-accent-deep">
                  {side}
                </span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={`Team ${side}`}
                  maxLength={30}
                  aria-label={`Team ${side} name`}
                  autoCapitalize="words"
                  enterKeyHint="done"
                  className="min-w-0 flex-1 bg-transparent py-2 text-[16px] font-semibold text-ink outline-none placeholder:text-faint"
                />
                <span className="tabular shrink-0 text-[13px] font-semibold text-muted">
                  {count}
                </span>
              </label>
            ))}
          </div>

          <section className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {rows.map((id) => (
              <PlayerSideRow
                key={id}
                className="px-3 py-1.5"
                name={nameOf(id)}
                value={sideOf(id)}
                onChange={(next) => moveTo(id, next)}
                captain={id === captainA || id === captainB}
                canLead={!common.includes(id)}
                onMakeCaptain={() => makeCaptain(id)}
              />
            ))}
          </section>
          {errorBanner}
        </main>
        {footer(
          <Button
            type="button"
            fullWidth
            size="lg"
            disabled={!ready}
            onClick={enterStart}
          >
            {ready ? `Next · ${countA} v ${countB}` : "Each team needs 2"}
          </Button>,
        )}
      </div>
    );
  }

  // ── Screen 3 (Individuals): order, overs each, first bowler ──
  if (individuals) {
    const first = order[0] ?? null;
    const bowlerOptions = order.filter((id) => id !== first);
    const line = oversEach > 0 ? `Limited · ${oversEach} ${oversEach === 1 ? "over" : "overs"} each` : "Unlimited";
    const canStartSolo = order.length >= 2 && !!bowler && bowler !== first;
    return (
      <div className="flex min-h-dvh flex-col bg-bg">
        {header}
        <main className="mx-auto w-full max-w-md flex-1 space-y-3 px-5 py-4 pb-32">
          <section className="divide-y divide-line rounded-2xl border border-line bg-surface">
            <button
              type="button"
              onClick={goBack}
              className="flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left"
            >
              <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">
                Individuals · {order.length} players
              </span>
              <span className="shrink-0 text-[13px] font-semibold text-muted">
                Change
              </span>
            </button>
            <div>
              <button
                type="button"
                aria-expanded={settingsOpen}
                onClick={() => {
                  defaultsApplied.current = true;
                  setSettingsOpen((v) => !v);
                }}
                className="flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left"
              >
                <span className="min-w-0 flex-1 text-[13px] text-muted">{line}</span>
                <span className="shrink-0 text-[13px] font-semibold text-muted">
                  {settingsOpen ? "Done" : "Change"}
                </span>
              </button>
              {settingsOpen ? (
                <div className="space-y-3 px-4 pb-4 pt-1">
                  <Choice
                    options={[
                      { value: "limited", label: "Limited" },
                      { value: "unlimited", label: "Unlimited" },
                    ]}
                    value={oversEach > 0 ? "limited" : "unlimited"}
                    onChange={(v) => setOversEach(v === "limited" ? 2 : 0)}
                  />
                  {oversEach > 0 ? (
                    <SettingRow label="Overs each">
                      <Stepper
                        value={oversEach}
                        decLabel="Fewer overs each"
                        incLabel="More overs each"
                        onDec={() =>
                          setOversEach((o) => Math.max(MIN_OVERS_EACH, o - 1))
                        }
                        onInc={() =>
                          setOversEach((o) => Math.min(MAX_OVERS_EACH, o + 1))
                        }
                      />
                    </SettingRow>
                  ) : null}
                  {grounds.length >= 2 && chosenGround ? (
                    <div className="flex flex-wrap gap-2">
                      {grounds.map((g) => (
                        <button
                          key={g._id}
                          type="button"
                          aria-pressed={g._id === chosenGround._id}
                          onClick={() => setGroundId(g._id)}
                          className={cn(
                            "min-h-11 rounded-lg border px-3 text-[13px] font-semibold",
                            g._id === chosenGround._id
                              ? "border-accent bg-accent-soft text-accent-deep"
                              : "border-line text-muted active:bg-bg",
                          )}
                        >
                          {g.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface">
            <div className="flex items-center justify-between gap-2 px-4 pt-3">
              <p className="text-[15px] font-semibold text-ink">Batting order</p>
              <button
                type="button"
                onClick={shuffleOrder}
                className="-my-2 flex min-h-11 items-center gap-1.5 px-2 text-[13px] font-semibold text-muted"
              >
                <Shuffle aria-hidden className="h-4 w-4" />
                Shuffle
              </button>
            </div>
            <ol className="divide-y divide-line px-1 pb-1">
              {order.map((id, i) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => batFirst(id)}
                    aria-label={i === 0 ? `${nameOf(id)} bats first` : `${nameOf(id)}: bat first`}
                    className="flex min-h-12 w-full items-center gap-3 px-3 text-left active:bg-bg"
                  >
                    <span className="tabular w-6 shrink-0 text-[13px] font-semibold text-faint">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">
                      {nameOf(id)}
                    </span>
                    {i === 0 ? (
                      <span className="shrink-0 text-[13px] font-semibold text-accent-deep">
                        Bats first
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ol>
          </section>

          <section className="divide-y divide-line rounded-2xl border border-line bg-surface">
            <button
              type="button"
              aria-expanded={openPick === "bowler"}
              onClick={() => setOpenPick(openPick === "bowler" ? null : "bowler")}
              className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left"
            >
              <span className="w-24 shrink-0 text-[13px] text-muted">Bowler</span>
              <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">
                {bowler ? nameOf(bowler) : "—"}
              </span>
              <ChevronDown
                aria-hidden
                className={cn(
                  "h-4 w-4 shrink-0 text-faint transition-transform",
                  openPick === "bowler" && "rotate-180",
                )}
              />
            </button>
            {openPick === "bowler" ? (
              <div className="flex flex-wrap gap-2 px-4 py-3">
                {bowlerOptions.map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={id === bowler}
                    onClick={() => {
                      setBowler(id);
                      setOpenPick(null);
                    }}
                    className={cn(
                      "min-h-11 rounded-lg border px-4 text-[13px] font-semibold",
                      id === bowler
                        ? "border-ink bg-ink text-bg"
                        : "border-line text-ink active:bg-bg",
                    )}
                  >
                    {nameOf(id)}
                  </button>
                ))}
              </div>
            ) : null}
          </section>
          {errorBanner}
        </main>
        {footer(
          <Button
            type="button"
            fullWidth
            size="lg"
            disabled={!canStartSolo || busy}
            onClick={() => void onStartIndividuals()}
          >
            {busy ? "Starting…" : "Start scoring"}
          </Button>,
        )}
      </div>
    );
  }

  // ── Screen 3: start ──
  const shownA = nameA || "Team A";
  const shownB = nameB || "Team B";
  if (tossOpen) {
    return (
      <div className="relative">
        <button
          type="button"
          aria-label="Close toss"
          onClick={() => setTossOpen(false)}
          className="fixed right-3 top-[calc(var(--safe-top)+0.75rem)] z-50 flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-muted shadow-card"
        >
          <X className="h-5 w-5" />
        </button>
        <CoinToss
          sideA={{ name: shownA }}
          sideB={{ name: shownB }}
          busy={false}
          error={null}
          onPickBatting={(side) => {
            pickBattingSide(side);
            setTossOpen(false);
          }}
        />
      </div>
    );
  }

  const settingsLine = [
    testsOn ? (format === "test" ? "Test" : "ODI") : null,
    `${overs} overs`,
    format === "test"
      ? `${durationMinutes} min`
      : `${oversPerPlayer} overs each`,
    solo ? "1 batter" : "2 batters",
    !solo && lastBatsmanAlone ? "Last man" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const battingIds = battingSide ? rosterOf(battingSide) : [];
  const bowlingIds = battingSide
    ? rosterOf(battingSide === "A" ? "B" : "A").filter(
        (id) => id !== striker && id !== nonStriker,
      )
    : [];
  const canStart =
    ready && !!battingSide && !!striker && !!bowler && (solo || !!nonStriker);

  function chooseOpener(kind: "striker" | "non" | "bowler", id: string) {
    if (kind === "bowler") setBowler(id);
    else {
      const current = kind === "striker" ? striker : nonStriker;
      const other = kind === "striker" ? nonStriker : striker;
      // Picking the other opener swaps the two.
      if (id === other) {
        setStriker(kind === "striker" ? id : current);
        setNonStriker(kind === "striker" ? current : id);
      } else if (kind === "striker") setStriker(id);
      else setNonStriker(id);
      if (bowler === id) {
        const nextBowler = rosterOf(battingSide === "A" ? "B" : "A").find(
          (x) => x !== id && x !== other,
        );
        setBowler(nextBowler ?? null);
      }
    }
    setOpenPick(null);
  }

  const openerRows = (
    [
      {
        kind: "striker",
        label: solo ? "Batter" : "Striker",
        value: striker,
        options: battingIds,
      },
      ...(solo
        ? []
        : [
            {
              kind: "non",
              label: "Non-striker",
              value: nonStriker,
              options: battingIds,
            },
          ]),
      {
        kind: "bowler",
        label: "Bowler",
        value: bowler,
        options: bowlingIds,
      },
    ] as Array<{
      kind: "striker" | "non" | "bowler";
      label: string;
      value: string | null;
      options: string[];
    }>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      {header}
      <main className="mx-auto w-full max-w-md flex-1 space-y-3 px-5 py-4 pb-32">
        <section className="divide-y divide-line rounded-2xl border border-line bg-surface">
          <button
            type="button"
            onClick={goToTeams}
            className="flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left"
          >
            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">
              {shownA} v {shownB}
            </span>
            <span className="shrink-0 text-[13px] font-semibold text-muted">
              Change
            </span>
          </button>
          <div>
            <button
              type="button"
              aria-expanded={settingsOpen}
              onClick={() => {
                // The scorer's own changes win over defaults that load late.
                defaultsApplied.current = true;
                setSettingsOpen((v) => !v);
              }}
              className="flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left"
            >
              <span className="min-w-0 flex-1 text-[13px] text-muted">
                {settingsLine}
              </span>
              <span className="shrink-0 text-[13px] font-semibold text-muted">
                {settingsOpen ? "Done" : "Change"}
              </span>
            </button>
            {settingsOpen ? (
              <div className="space-y-3 px-4 pb-4 pt-1">
                <SettingRow label="Overs">
                  <NumberField
                    aria-label="Overs per innings"
                    value={overs}
                    min={1}
                    max={200}
                    onChange={setOvers}
                  />
                </SettingRow>
                {format === "test" ? (
                  <SettingRow label="Minutes">
                    <NumberField
                      aria-label="Match time in minutes"
                      value={durationMinutes}
                      min={MIN_TEST_MINUTES}
                      max={MAX_TEST_MINUTES}
                      onChange={setDurationMinutes}
                    />
                  </SettingRow>
                ) : (
                  <SettingRow label="Overs each">
                    <Stepper
                      value={oversPerPlayer}
                      decLabel="Fewer overs each"
                      incLabel="More overs each"
                      onDec={() => setOversPerPlayer((o) => Math.max(2, o - 2))}
                      onInc={() => setOversPerPlayer((o) => Math.min(20, o + 2))}
                    />
                  </SettingRow>
                )}
                <SettingRow label="Batters">
                  <Choice
                    options={[
                      { value: "double", label: "Two" },
                      { value: "single", label: "One" },
                    ]}
                    value={battingMode}
                    onChange={setBattingMode}
                  />
                </SettingRow>
                {!solo ? (
                  <SettingRow label="Last man">
                    <Choice
                      options={[
                        { value: "yes", label: "Yes" },
                        { value: "no", label: "No" },
                      ]}
                      value={lastBatsmanAlone ? "yes" : "no"}
                      onChange={(v) => setLastBatsmanAlone(v === "yes")}
                    />
                  </SettingRow>
                ) : null}
                {grounds.length >= 2 && chosenGround ? (
                  <div className="flex flex-wrap gap-2">
                    {grounds.map((g) => (
                      <button
                        key={g._id}
                        type="button"
                        aria-pressed={g._id === chosenGround._id}
                        onClick={() => setGroundId(g._id)}
                        className={cn(
                          "min-h-11 rounded-lg border px-3 text-[13px] font-semibold",
                          g._id === chosenGround._id
                            ? "border-accent bg-accent-soft text-accent-deep"
                            : "border-line text-muted active:bg-bg",
                        )}
                      >
                        {g.name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-surface p-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <p className="text-[15px] font-semibold text-ink">Who bats first?</p>
            <button
              type="button"
              onClick={() => setTossOpen(true)}
              className="-my-2 min-h-11 px-2 text-[13px] font-semibold text-muted underline underline-offset-4"
            >
              Toss
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { side: "A", name: shownA },
                { side: "B", name: shownB },
              ] as const
            ).map(({ side, name }) => (
              <button
                key={side}
                type="button"
                aria-pressed={battingSide === side}
                onClick={() => pickBattingSide(side)}
                className={cn(
                  "min-h-12 min-w-0 truncate rounded-xl border px-3 text-[15px] font-semibold active:scale-[0.98]",
                  battingSide === side
                    ? "border-ink bg-ink text-bg"
                    : "border-line text-ink",
                )}
              >
                {name}
              </button>
            ))}
          </div>
        </section>

        {battingSide ? (
          <section className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {openerRows.map((row) => (
              <div key={row.kind}>
                <button
                  type="button"
                  aria-expanded={openPick === row.kind}
                  onClick={() =>
                    setOpenPick(openPick === row.kind ? null : row.kind)
                  }
                  className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left"
                >
                  <span className="w-24 shrink-0 text-[13px] text-muted">
                    {row.label}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">
                    {row.value ? nameOf(row.value) : "—"}
                  </span>
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      "h-4 w-4 shrink-0 text-faint transition-transform",
                      openPick === row.kind && "rotate-180",
                    )}
                  />
                </button>
                {openPick === row.kind ? (
                  <div className="flex flex-wrap gap-2 px-4 pb-3">
                    {row.options.map((id) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={id === row.value}
                        onClick={() => chooseOpener(row.kind, id)}
                        className={cn(
                          "min-h-11 rounded-lg border px-4 text-[13px] font-semibold",
                          id === row.value
                            ? "border-ink bg-ink text-bg"
                            : "border-line text-ink active:bg-bg",
                        )}
                      >
                        {nameOf(id)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}
        {errorBanner}
      </main>
      {footer(
        <Button
          type="button"
          fullWidth
          size="lg"
          disabled={!canStart || busy}
          onClick={() => void onStart()}
        >
          {busy
            ? "Starting…"
            : !ready
              ? "Each team needs 2"
              : battingSide && !bowler
              ? "No bowler left on the other team"
              : "Start scoring"}
        </Button>,
      )}
    </div>
  );
}
