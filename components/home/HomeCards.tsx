"use client";

import { useAuth } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/Button";
import { TruncText } from "@/components/ui/TruncText";
import { api } from "@/convex/_generated/api";
import { matchDate } from "@/lib/dates";
import { formatBg, formatKind } from "@/lib/formatColor";
import { cn } from "@/lib/utils";
import type { FunctionReturnType } from "convex/server";
import { ChevronRight, Eye, MoreVertical, Pencil, Trophy } from "lucide-react";
import Link from "next/link";

/**
 * Home's cards.
 *
 * Two rules shape all of them:
 *
 * 1. **One team name per line.** "Team Amarnath vs Team Na…" on a shared line
 *    is worse than useless — you cannot tell Naman from Nagesh. Names get a
 *    full-width line each, so what truncates is the tail of one name rather
 *    than the identity of a side.
 * 2. **Every card says what kind of match it was.** Overs alone lie about a
 *    Test (it carries whatever cap was typed at create), so the meta line
 *    always leads with the format.
 */

export type MatchRow = FunctionReturnType<typeof api.matches.list>[number];
export type SeriesRow = FunctionReturnType<typeof api.tournaments.list>[number];

export function matchType(
  m: Pick<MatchRow, "format" | "overs"> & {
    individuals?: { players: number; oversEach?: number } | null;
  },
) {
  if (m.individuals) return "Individuals";
  return m.format === "test" ? "Test" : `${m.overs} ov`;
}

/**
 * resultText reads "{winner} won by 5 runs", and the winner's name is already
 * the first line of the card — strip the duplicate so the meta line carries
 * the margin and nothing else. Anything unexpected falls through whole.
 */
function marginText(resultText: string | undefined, winnerName?: string) {
  if (!resultText) return null;
  if (winnerName && resultText.startsWith(`${winnerName} `)) {
    return resultText.slice(winnerName.length + 1);
  }
  return resultText;
}

/** "won by 15 runs" → "Won by 15 runs" once the winner's name is stripped. */
function sentenceCase(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The POTM's day in the words people use: "42 runs · 2 wkts". Real scorecard
 * numbers, not points. At most the three things that earn points, and only
 * the ones that happened.
 */
function potmFigures(p: MatchRow["potm"][number]) {
  return [
    p.runs > 0 ? `${p.runs} run${p.runs === 1 ? "" : "s"}` : null,
    p.wickets > 0 ? `${p.wickets} wkt${p.wickets === 1 ? "" : "s"}` : null,
    p.catches > 0 ? `${p.catches} catch${p.catches === 1 ? "" : "es"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * A close finish, read straight off the result sentence. With two regular
 * sides, every card carries the same two names — the margin is what makes one
 * game different from the next, so a nail-biter earns a mark: down to the
 * last pair (≤1 wicket) or a handful of runs (≤5).
 */
function isThriller(resultText: string | undefined) {
  if (!resultText) return false;
  const m = /won by (\d+) (run|wicket)/.exec(resultText);
  if (!m) return false;
  const n = Number(m[1]);
  return m[2] === "wicket" ? n <= 1 : n <= 5;
}

function ThrillerChip() {
  return (
    <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-accent-deep">
      Thriller
    </span>
  );
}

function TournamentChip({ name, dark }: { name: string; dark?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        dark ? "bg-white/10 text-bg/70" : "bg-ink/[0.06] text-muted",
      )}
    >
      <Trophy className="h-3 w-3 shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  );
}

function ResumeOrWatch({ matchId, dark }: { matchId: string; dark?: boolean }) {
  const { isObserver } = useAuth();
  if (isObserver) {
    return (
      <Button
        href={`/matches/${matchId}/watch`}
        fullWidth
        className={
          dark ? "bg-bg text-ink shadow-none active:bg-bg/90" : undefined
        }
      >
        <Eye className="h-[18px] w-[18px]" strokeWidth={2.4} />
        Watch live
      </Button>
    );
  }
  return (
    <Button
      href={`/matches/${matchId}/score`}
      fullWidth
      className={
        dark ? "bg-bg text-ink shadow-none active:bg-bg/90" : undefined
      }
    >
      <Pencil className="h-[18px] w-[18px]" strokeWidth={2.4} />
      Resume scoring
    </Button>
  );
}

function LivePill({ dark }: { dark?: boolean }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide",
        dark ? "bg-accent/20 text-accent" : "bg-accent-soft text-accent-deep",
      )}
    >
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
      Live
    </span>
  );
}

/** Options menu shared by the hero and the ordinary cards. */
export function MatchMenu({
  match,
  label,
  menuOpen,
  onToggleMenu,
  onEnd,
  onDelete,
  dark,
}: {
  match: MatchRow;
  label: string;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onEnd: (matchId: string, label: string) => void;
  onDelete: (matchId: string, label: string) => void;
  dark?: boolean;
}) {
  const { isObserver } = useAuth();
  const canEnd = match.status === "live" || match.status === "scheduled";
  if (isObserver) return null;
  return (
    <>
      <button
        type="button"
        aria-label={`Options for ${label}`}
        onClick={onToggleMenu}
        className={cn(
          "absolute right-0.5 top-0.5 flex h-11 w-11 items-center justify-center rounded-xl",
          dark ? "text-bg/70 active:bg-white/10" : "text-faint active:bg-bg",
        )}
      >
        <MoreVertical className="h-5 w-5" />
      </button>

      {menuOpen ? (
        <>
          <button
            type="button"
            aria-label="Close menu"
            onClick={onToggleMenu}
            className="fixed inset-0 z-10 cursor-default"
          />
          <div className="absolute right-2 top-12 z-20 w-44 overflow-hidden rounded-2xl border border-line bg-surface shadow-lift">
            {canEnd ? (
              <button
                type="button"
                onClick={() => onEnd(match._id, label)}
                className="block min-h-11 w-full px-4 py-3 text-left text-[13px] font-medium text-ink active:bg-bg hover:bg-bg"
              >
                End without result
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onDelete(match._id, label)}
              className="block min-h-11 w-full border-t border-line px-4 py-3 text-left text-[13px] font-medium text-danger active:bg-danger-soft hover:bg-danger-soft"
            >
              Delete match
            </button>
          </div>
        </>
      ) : null}
    </>
  );
}

/**
 * The live match, front and centre. Tapping the card watches (read-only, since
 * everyone in the org can score and a mis-tap on the pad corrupts the match);
 * "Resume scoring" is the one deliberate way onto the pad.
 */
export function LiveHero({
  match,
  menuOpen,
  onToggleMenu,
  onEnd,
  onDelete,
}: {
  match: MatchRow;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onEnd: (matchId: string, label: string) => void;
  onDelete: (matchId: string, label: string) => void;
}) {
  const ind = match.individuals;
  const label = ind
    ? "Individuals"
    : `${match.sideAName} vs ${match.sideBName}`;
  // Mid-break the score belongs to the innings that just ended while
  // battingSide already points at whoever is next — don't pin one to the other.
  // Individuals: the total of everyone's runs means nothing, so no score.
  const scoring = !ind && match.live && !match.live.inBreak;
  const battingName =
    match.live?.battingSide === "A" ? match.sideAName : match.sideBName;
  const otherName =
    match.live?.battingSide === "A" ? match.sideBName : match.sideAName;

  return (
    <div
      className={cn(
        "relative rounded-2xl text-bg shadow-card",
        formatBg(formatKind(match)),
      )}
    >
      <Link
        href={`/matches/${match._id}/watch`}
        className="block px-4 pb-4 pt-4 active:opacity-80"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pr-11">
          <LivePill dark />
          <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-bg/70">
            {matchType(match)}
          </span>
          {match.tournamentName ? (
            <TournamentChip dark name={match.tournamentName} />
          ) : null}
        </div>

        {scoring ? (
          <>
            <TruncText
              lines={2}
              className="mt-3 text-[15px] font-semibold text-bg"
            >
              {battingName}
            </TruncText>
            <p className="tabular mt-0.5 flex items-baseline gap-2 text-[2.5rem] font-semibold leading-none tracking-tight text-bg">
              {match.live!.totalRuns}
              <span className="text-bg/70">/</span>
              {match.live!.wickets}
              <span className="text-[13px] font-normal text-bg/70">
                {match.live!.oversText} ov
              </span>
            </p>
            <TruncText lines={2} className="mt-2 text-[13px] text-bg/70">
              {`v ${otherName}`}
            </TruncText>
            {match.live!.target ? (
              <p className="tabular mt-0.5 text-[13px] text-accent">
                Chasing {match.live!.target}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <TruncText
              lines={2}
              className="mt-3 text-[15px] font-semibold text-bg"
            >
              {ind ? `${ind.players} players` : match.sideAName}
            </TruncText>
            {ind ? null : (
              <TruncText
                lines={2}
                className="mt-0.5 text-[15px] font-semibold text-bg/70"
              >
                {match.sideBName}
              </TruncText>
            )}
            <p className="mt-2 text-[13px] text-bg/70">
              {match.live?.inBreak ? "Innings break" : "Match in progress"}
            </p>
          </>
        )}
      </Link>

      <div className="px-4 pb-4">
        <ResumeOrWatch matchId={match._id} dark />
      </div>

      <MatchMenu
        dark
        match={match}
        label={label}
        menuOpen={menuOpen}
        onToggleMenu={onToggleMenu}
        onEnd={onEnd}
        onDelete={onDelete}
      />
    </div>
  );
}

export function MatchCard({
  match,
  menuOpen,
  onToggleMenu,
  onEnd,
  onDelete,
}: {
  match: MatchRow;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onEnd: (matchId: string, label: string) => void;
  onDelete: (matchId: string, label: string) => void;
}) {
  const { isObserver } = useAuth();
  const isLive = match.status === "live";
  // Live goes to the read-only watch view — the pad is one deliberate tap on.
  // An observer has no pad, so a scheduled match opens the card instead.
  const href = isLive
    ? `/matches/${match._id}/watch`
    : match.status === "scheduled" && !isObserver
      ? `/matches/${match._id}/score`
      : `/matches/${match._id}`;
  const ind = match.individuals;
  const label = ind
    ? "Individuals"
    : `${match.sideAName} vs ${match.sideBName}`;

  // A finished match leads with whoever won: the trophy and the running order
  // answer "who won" before you read a word of the result.
  const decided =
    match.status === "completed" && match.winnerSide !== undefined;
  const winnerName =
    match.winnerSide === "A"
      ? match.sideAName
      : match.winnerSide === "B"
        ? match.sideBName
        : undefined;
  const [first, second] = (
    ind
      ? [
          {
            name: individualsLine(ind),
            score: null,
          },
          { name: "", score: null },
        ]
      : decided && match.winnerSide === "B"
        ? [
            { name: match.sideBName, score: match.scoreB },
            { name: match.sideAName, score: match.scoreA },
          ]
        : [
            { name: match.sideAName, score: match.scoreA },
            { name: match.sideBName, score: match.scoreB },
          ]
  ) as Array<{ name: string; score: string | null }>;

  const battingName =
    match.live?.battingSide === "A" ? match.sideAName : match.sideBName;

  const meta =
    ind && isLive
      ? "In progress"
      : isLive && match.live && !match.live.inBreak
        ? `${battingName} ${match.live.totalRuns}/${match.live.wickets} (${match.live.oversText})`
        : isLive && match.live?.inBreak
          ? "Innings break"
          : match.status === "live"
            ? "In progress"
            : match.status === "scheduled"
              ? "Tap to continue setup"
              : match.status === "abandoned"
                ? (match.resultText ?? "No result")
                : (marginText(match.resultText, winnerName) ??
                  "Result pending");

  // Individuals: the winner is Player of the Match and already leads the
  // result line, so no second footer.
  const potm = ind ? [] : (match.potm ?? []);
  const indWon = !!ind && match.status === "completed";

  return (
    <div
      className={cn(
        "relative rounded-2xl border bg-surface transition",
        isLive ? "border-accent/50 shadow-card" : "border-line",
      )}
    >
      {/* Three groups, top to bottom: who played and what they made, how it
          ended, who owned the day. The scoreline pair is one block; the result
          sits under it with the format pinned to the score column; POTM gets
          its own footer behind a hairline so it never reads as a third team. */}
      <Link href={href} className="block min-h-12 active:opacity-70">
        <div className="px-4 pb-3 pr-11 pt-3.5">
          {match.tournamentName ? (
            <div className="mb-2">
              <TournamentChip name={match.tournamentName} />
            </div>
          ) : null}
          {/* One left edge per card, and the same one on every card: the
              trophy gets a reserved gutter rather than indenting the winner's
              name past everybody else's. */}
          <div className="flex gap-1.5">
            <span className="w-4 shrink-0">
              {decided ? (
                <Trophy className="mt-1 h-3.5 w-3.5 text-accent-deep" />
              ) : null}
            </span>
            <div className="min-w-0 flex-1">
              {/* Each side gets its line: name left, scoreline right. The
                  score is what makes game N different from game N+1 between
                  the same two teams — it reads in tabular ink. */}
              <div className="flex items-baseline gap-2">
                <TruncText
                  lines={2}
                  className="flex-1 text-[15px] font-semibold text-ink"
                >
                  {first.name}
                </TruncText>
                {isLive ? <LivePill /> : null}
                {first.score ? (
                  <span className="tabular shrink-0 text-[15px] font-semibold text-ink">
                    {first.score}
                  </span>
                ) : null}
              </div>
              <div className={cn("flex items-baseline gap-2", ind && "hidden")}>
                <TruncText lines={2} className="flex-1 text-[15px] text-muted">
                  {second.name}
                </TruncText>
                {second.score ? (
                  <span className="tabular shrink-0 text-[15px] font-medium text-muted">
                    {second.score}
                  </span>
                ) : null}
              </div>

              {/* How it ended, left; what kind of match, right under the
                  scores it qualifies. The margin reads in ink — it is what
                  tells this game apart from the last one. */}
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={cn(
                    "tabular min-w-0 flex-1 text-[13px]",
                    decided || indWon ? "font-medium text-ink" : "text-muted",
                  )}
                >
                  {sentenceCase(meta)}
                </span>
                {decided && isThriller(match.resultText) ? (
                  <ThrillerChip />
                ) : null}
                <span className="tabular shrink-0 text-[13px] text-muted">
                  {/* A live card already carries its score here, and it is
                      today's game; the date would only crowd it. */}
                  {isLive ? "" : `${matchDate(match.createdAt)} · `}
                  {matchType(match)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {potm.length > 0 ? (
          <div className="mx-4 flex items-baseline gap-2 border-t border-line py-2.5 pl-[22px] pr-7">
            <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-accent-deep">
              POTM
            </span>
            {/* Name and figures share the line when they fit; a long name
                pushes the figures under it rather than squeezing either. */}
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2">
              <span className="max-w-full text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">
                {potm.map((p) => p.name).join(" & ")}
              </span>
              {potm.length === 1 ? (
                <span className="tabular text-[13px] text-muted">
                  {potmFigures(potm[0])}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </Link>

      <MatchMenu
        match={match}
        label={label}
        menuOpen={menuOpen}
        onToggleMenu={onToggleMenu}
        onEnd={onEnd}
        onDelete={onDelete}
      />
    </div>
  );
}

/**
 * The running series. Wins sit in a column beside the squad names rather than
 * inline as "A 0 — 1 B", which put two team names on one line, and the pips
 * make "how far in are we" a shape instead of a sentence.
 */
export function SeriesCard({ series }: { series: SeriesRow }) {
  const left = Math.max(0, series.matchCount - series.played);
  return (
    <Link
      href={`/tournaments/${series._id}`}
      className="block min-h-12 rounded-2xl border border-line bg-surface px-4 py-3 transition active:opacity-70"
    >
      <div className="flex items-center gap-2">
        <Trophy className="h-4 w-4 shrink-0 text-accent-deep" />
        <TruncText
          lines={2}
          className="flex-1 text-[15px] font-semibold text-ink"
        >
          {series.name}
        </TruncText>
        <span className="shrink-0 rounded-full bg-ink/[0.06] px-2 py-0.5 text-[11px] font-semibold text-muted">
          {series.format === "test" ? "Test" : "ODI"}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-faint" />
      </div>

      <div className="mt-2 space-y-0.5">
        {[
          { name: series.sideAName, wins: series.winsA },
          { name: series.sideBName, wins: series.winsB },
        ].map((side) => (
          <div key={side.name} className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-[15px] text-ink">
              {side.name}
            </span>
            <span
              className={cn(
                "tabular shrink-0 text-[15px] font-semibold",
                side.wins > 0 ? "text-ink" : "text-faint",
              )}
            >
              {side.wins}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        {/* Discrete pips, not a continuous meter — a series is a countable
            number of matches, so the bar should be countable too. */}
        <span className="flex flex-1 gap-1">
          {Array.from({ length: series.matchCount }, (_, i) => (
            <span
              key={i}
              className={cn(
                "h-1.5 flex-1 rounded-full",
                i < series.played ? "bg-accent" : "bg-line",
              )}
            />
          ))}
        </span>
        <span className="tabular shrink-0 text-[11px] text-faint">
          {series.played}/{series.matchCount} played
          {left > 0 ? ` · ${left} to go` : ""}
        </span>
      </div>
    </Link>
  );
}

/** "3 players · 2 overs each", or "3 players · Unlimited". */
function individualsLine(ind: { players: number; oversEach?: number }) {
  const overs =
    ind.oversEach === undefined
      ? "Unlimited"
      : `${ind.oversEach} ${ind.oversEach === 1 ? "over" : "overs"} each`;
  return `${ind.players} players · ${overs}`;
}

/**
 * Home's last result, larger than a list card: both scores, who won and by
 * how much, and the Player of the Match. The whole card opens the scorecard.
 */
export function ResultCard({ match }: { match: MatchRow }) {
  const ind = match.individuals;
  // Individuals: the winner is the Player of the Match and the result line
  // already names them, so the card skips the sides and the POTM block.
  const potm = ind ? [] : (match.potm ?? []);
  const indWon = !!ind && !!match.resultText && match.status === "completed";
  const sides = [
    { side: "A" as const, name: match.sideAName, score: match.scoreA },
    { side: "B" as const, name: match.sideBName, score: match.scoreB },
  ];
  return (
    <Link
      href={`/matches/${match._id}`}
      className="mt-3 block rounded-2xl border border-line bg-surface px-4 py-4 shadow-card active:bg-bg"
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-[11px] font-semibold uppercase tracking-wide text-faint">
          Last result
        </span>
        {match.tournamentName ? (
          <TournamentChip name={match.tournamentName} />
        ) : null}
        <span className="tabular shrink-0 text-[13px] text-muted">
          {matchDate(match.createdAt)} · {matchType(match)}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-faint" />
      </div>
      {ind ? (
        <p className="mt-2 text-[15px] font-semibold text-muted">
          {individualsLine(ind)}
        </p>
      ) : (
        <div className="mt-2 space-y-1">
          {sides.map((s) => {
            const won = match.winnerSide === s.side;
            return (
              <div key={s.side} className="flex items-baseline gap-2">
                <TruncText
                  lines={2}
                  className={cn(
                    "flex-1 text-[15px] font-semibold",
                    won ? "text-ink" : "text-muted",
                  )}
                >
                  {s.name}
                </TruncText>
                {/* A side that never faced a ball still gets a line, so the
                  card never shows one team with a score and one without. */}
                {s.score ? (
                  <span
                    className={cn(
                      "tabular shrink-0 text-2xl font-semibold tracking-tight",
                      won ? "text-ink" : "text-muted",
                    )}
                  >
                    {s.score}
                  </span>
                ) : (
                  <span className="shrink-0 text-[13px] text-muted">
                    Did not bat
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="mt-2 flex items-center gap-1.5 text-[15px] font-semibold text-ink">
        {match.winnerSide || (indWon && match.resultText !== "No winner") ? (
          <Trophy className="h-4 w-4 shrink-0 text-accent-deep" />
        ) : null}
        <span className="min-w-0">{match.resultText ?? "Result pending"}</span>
      </p>
      {potm.length > 0 ? (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-accent-deep">
            Player of the Match
          </p>
          <p className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-[15px] font-semibold text-ink [overflow-wrap:anywhere]">
              {potm.map((p) => p.name).join(" & ")}
            </span>
            {potm.length === 1 ? (
              <span className="tabular text-[13px] text-muted">
                {potmFigures(potm[0])}
              </span>
            ) : null}
          </p>
        </div>
      ) : null}
    </Link>
  );
}
