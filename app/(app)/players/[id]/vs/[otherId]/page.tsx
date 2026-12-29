"use client";

import { ComparePicker } from "@/components/player/ComparePicker";
import { useAuth } from "@/components/providers/AuthProvider";
import {
  SeasonScopeMenu,
  type Scope,
} from "@/components/shelf/SeasonScopeMenu";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { TruncText } from "@/components/ui/TruncText";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Compare = NonNullable<FunctionReturnType<typeof api.stats.compare>>;
type Side = Compare["a"];

/**
 * The tug bar never lets one side vanish: a 100–0 split would read as a
 * full bar with nobody on the other end.
 */
const TUG_MIN_SHARE = 0.08;

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 * What the screen calls each player: first names, unless the two share one,
 * when only the full names tell them apart.
 */
function shortNames(a: Side, b: Side): [string, string] {
  const fa = firstName(a.displayName);
  const fb = firstName(b.displayName);
  return fa === fb ? [a.displayName, b.displayName] : [fa, fb];
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-xl font-semibold text-bg">
      {initials(name)}
    </span>
  );
}

/** One side of the header: tap the player to put someone else there. */
function PlayerPick({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Change ${name}`}
      className="flex min-w-0 flex-col items-center gap-2 rounded-2xl pb-1 pt-1 active:bg-white/10"
    >
      <Avatar name={name} />
      <span className="flex min-w-0 max-w-full items-start gap-0.5">
        <TruncText
          lines={2}
          className="text-center text-[15px] font-semibold text-bg"
        >
          {name}
        </TruncText>
        <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-bg/70" />
      </span>
    </button>
  );
}

/** Met = any counted ball or any dismissal: junior balls are left out of
 * `balls`, but a wicket off one still counts. */
const met = (d: { balls: number; outs: number }) => d.balls > 0 || d.outs > 0;

/** The verdict and the tug bar: who is ahead, before a number is read. */
function Verdict({ data }: { data: Compare }) {
  const v = data.verdict;
  const [nameA, nameB] = shortNames(data.a, data.b);
  const share = Math.min(1 - TUG_MIN_SHARE, Math.max(TUG_MIN_SHARE, v.shareA));
  const neverMet = !met(data.aBats) && !met(data.bBats);
  // Each name moves to a new line whole; it only breaks inside if it cannot
  // fit a line on its own.
  const name = "inline-block max-w-full [overflow-wrap:anywhere]";
  const end = "w-8 shrink-0 text-[11px] font-semibold text-bg/70";
  return (
    <div className="mt-5">
      {v.kind === "owns" ? (
        <p className="text-center text-2xl font-semibold uppercase tracking-tight text-bg">
          <span className={cn(name, "text-accent")}>
            {v.winner === "a" ? nameA : nameB}
          </span>{" "}
          owns{" "}
          <span className={name}>{v.winner === "a" ? nameB : nameA}</span>
        </p>
      ) : v.kind === "level" ? (
        <p className="text-center text-2xl font-semibold uppercase tracking-tight text-bg">
          Level
        </p>
      ) : (
        <p className="text-center text-[13px] font-semibold text-bg/70">
          {neverMet ? "Never faced each other" : "Not enough balls yet"}
        </p>
      )}
      {/* Initials at each end, so left and right map to the players. */}
      <div className="mt-3 flex items-center gap-2" aria-hidden>
        <span className={end}>{initials(data.a.displayName)}</span>
        {v.kind === "few" ? (
          <div className="h-3 flex-1 rounded-full bg-white/10" />
        ) : (
          <div className="flex h-3 flex-1 gap-0.5">
            <div
              className={cn(
                "h-full rounded-l-full",
                v.kind === "owns" && v.winner === "a"
                  ? "bg-accent"
                  : v.kind === "owns"
                    ? "bg-white/15"
                    : "bg-white/30",
              )}
              style={{ width: `${share * 100}%` }}
            />
            <div
              className={cn(
                "h-full flex-1 rounded-r-full",
                v.kind === "owns" && v.winner === "b"
                  ? "bg-accent"
                  : v.kind === "owns"
                    ? "bg-white/15"
                    : "bg-white/30",
              )}
            />
          </div>
        )}
        <span className={cn(end, "text-right")}>
          {initials(data.b.displayName)}
        </span>
      </div>
    </div>
  );
}

/** One direction: a batter's runs off the other, the balls, and how many times out. */
function DuelRow({
  name,
  duel,
}: {
  name: string;
  duel: Compare["aBats"];
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-muted">
          <TruncText>{`${name} bats`}</TruncText>
        </p>
        <p className="mt-0.5 text-2xl font-semibold tabular text-ink">
          {duel.runs}
          <span className="ml-1.5 text-[13px] font-normal text-faint">
            ({duel.balls})
          </span>
        </p>
      </div>
      <p className="shrink-0 text-right tabular">
        <span className="text-xl font-semibold text-ink">{duel.outs}</span>
        <span className="ml-1 text-[13px] font-semibold text-muted">
          {duel.outs === 1 ? "out" : "outs"}
        </span>
      </p>
    </div>
  );
}

type Better = "high" | "low" | "none";
type Row = {
  label: string;
  a: number | null;
  b: number | null;
  text: (n: number) => string;
  better: Better;
};

function rowsOf(a: Side, b: Side): Row[] {
  const whole = (n: number) => String(n);
  const one = (n: number) => n.toFixed(1);
  return [
    { label: "Matches", a: a.matches, b: b.matches, text: whole, better: "none" },
    { label: "Runs", a: a.batting?.runs ?? null, b: b.batting?.runs ?? null, text: whole, better: "high" },
    { label: "Average", a: a.batting?.average ?? null, b: b.batting?.average ?? null, text: one, better: "high" },
    {
      label: "Strike rate",
      a: a.batting?.strikeRate ?? null,
      b: b.batting?.strikeRate ?? null,
      text: (n) => n.toFixed(0),
      better: "high",
    },
    { label: "Wickets", a: a.bowling?.wickets ?? null, b: b.bowling?.wickets ?? null, text: whole, better: "high" },
    { label: "Economy", a: a.bowling?.economy ?? null, b: b.bowling?.economy ?? null, text: one, better: "low" },
    { label: "Catches", a: a.catches, b: b.catches, text: whole, better: "high" },
    { label: "Drops", a: a.drops, b: b.drops, text: whole, better: "low" },
  ];
}

/** Which side has the better number, or none on a tie or a missing side. */
function winnerOf(r: Row): "a" | "b" | null {
  if (r.better === "none" || r.a === null || r.b === null || r.a === r.b) return null;
  const aAhead = r.better === "high" ? r.a > r.b : r.a < r.b;
  return aAhead ? "a" : "b";
}

/**
 * The mirrored list: label in the middle, a bar out from the centre on each
 * side. The better number of each pair is the gold one.
 */
function Butterfly({ a, b }: { a: Side; b: Side }) {
  const rows = rowsOf(a, b);
  const [nameA, nameB] = shortNames(a, b);
  return (
    <div className="rounded-2xl border border-line bg-surface px-4 py-2 shadow-card">
      <div className="grid grid-cols-[1fr_5.5rem_1fr] items-center gap-2 border-b border-line pb-2 pt-1">
        <TruncText className="text-[13px] font-semibold text-ink">
          {nameA}
        </TruncText>
        <span />
        <TruncText className="text-right text-[13px] font-semibold text-ink">
          {nameB}
        </TruncText>
      </div>
      {rows.map((r) => {
        const win = winnerOf(r);
        const max = Math.max(r.a ?? 0, r.b ?? 0);
        const width = (n: number | null) =>
          n === null || max <= 0 ? 0 : (n / max) * 100;
        const bar = (n: number | null, side: "a" | "b") =>
          n === null || n <= 0 ? null : (
            <span
              className={cn(
                "block h-2 rounded-full",
                win === side ? "bg-accent" : "bg-ink/15",
              )}
              style={{ width: `${width(n)}%` }}
            />
          );
        const num = (n: number | null, side: "a" | "b") => (
          <span
            className={cn(
              "w-12 shrink-0 text-[15px] font-semibold tabular",
              side === "b" && "text-right",
              n === null
                ? "text-faint"
                : win === side
                  ? "text-accent-deep"
                  : "text-ink",
            )}
          >
            {n === null ? "–" : r.text(n)}
          </span>
        );
        return (
          <div
            key={r.label}
            className="grid min-h-11 grid-cols-[1fr_5.5rem_1fr] items-center gap-2"
          >
            <div className="flex items-center gap-2">
              {num(r.a, "a")}
              <div className="flex flex-1 justify-end">{bar(r.a, "a")}</div>
            </div>
            <span className="text-center text-[11px] font-semibold uppercase tracking-wide text-faint">
              {r.label}
            </span>
            <div className="flex items-center gap-2">
              <div className="flex flex-1">{bar(r.b, "b")}</div>
              {num(r.b, "b")}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function ComparePage() {
  const params = useParams();
  const router = useRouter();
  const search = useSearchParams();
  const userId = params.id as Id<"users">;
  const otherId = params.otherId as Id<"users">;
  const { token, activeOrgId, features, featuresLive } = useAuth();
  const [picking, setPicking] = useState<"a" | "b" | null>(null);

  // Off for the community: back to the profile, which has no VS button then.
  const off = featuresLive && !features.compare;
  useEffect(() => {
    if (off) router.replace(`/players/${userId}`);
  }, [off, router, userId]);

  const seasons = useQuery(
    api.seasons.list,
    token && activeOrgId ? { token, orgId: activeOrgId } : "skip",
  );
  const seasonParam = search.get("season");
  const selectedSeason =
    seasons?.find((s) => String(s._id) === seasonParam) ?? null;
  const fresh = useQuery(
    api.stats.compare,
    token && activeOrgId && features.compare && seasons !== undefined
      ? {
          token,
          orgId: activeOrgId,
          userId,
          otherId,
          ...(selectedSeason ? { seasonId: selectedSeason._id } : {}),
        }
      : "skip",
  );
  // A new season or a changed side keeps the last numbers on screen, dimmed,
  // until the new ones land, as the profile does. Kept while one of the two
  // players stays, so a link to a fresh pair starts clean.
  const kept = useRef<{ userId: string; otherId: string; data: typeof fresh }>();
  if (fresh !== undefined) kept.current = { userId, otherId, data: fresh };
  const data =
    fresh !== undefined
      ? fresh
      : kept.current?.userId === userId || kept.current?.otherId === otherId
        ? kept.current.data
        : undefined;
  const switching = fresh === undefined && data !== undefined;

  const go = (
    left: Id<"users">,
    right: Id<"users">,
    scope: Scope | null,
  ) => {
    const season =
      scope === null
        ? selectedSeason?._id
        : scope === "all"
          ? undefined
          : scope.seasonId;
    router.replace(
      `/players/${left}/vs/${right}${season ? `?season=${season}` : ""}`,
    );
  };

  if (off || data === undefined || seasons === undefined) {
    return (
      <div className="flex items-center justify-center bg-bg py-24">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }
  if (data === null) {
    return (
      <div className="px-5 py-8">
        <EmptyState
          title="Nothing to compare"
          body="Removed, or an old link."
          action={<Button href={`/players/${userId}`}>Back to profile</Button>}
        />
      </div>
    );
  }

  const { a, b } = data;
  const [nameA, nameB] = shortNames(a, b);
  const neverMet = !met(data.aBats) && !met(data.bBats);
  return (
    <div className="bg-bg pb-4">
      <header className="bg-ink px-5 pb-5 pt-[calc(var(--safe-top)+0.5rem)] text-bg">
        <div className="mx-auto max-w-md">
          <div className="flex items-center justify-between">
            <button
              type="button"
              aria-label="Back"
              onClick={() => router.back()}
              className="-ml-2 flex h-11 w-11 items-center justify-center rounded-lg text-bg/70 active:bg-white/10"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            {seasons && seasons.length > 0 ? (
              <div className="flex justify-end">
                <SeasonScopeMenu
                  seasons={seasons}
                  selected={selectedSeason}
                  onSelect={(next) => go(userId, otherId, next)}
                  tone="dark"
                />
              </div>
            ) : null}
          </div>

          <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-start gap-3">
            <PlayerPick
              name={a.displayName}
              onClick={() => setPicking("a")}
            />
            <span className="pt-4 text-xl font-semibold tracking-tight text-accent">
              VS
            </span>
            <PlayerPick
              name={b.displayName}
              onClick={() => setPicking("b")}
            />
          </div>

          <Verdict data={data} />
        </div>
      </header>

      <main
        className={cn(
          "mx-auto max-w-md space-y-6 px-5 py-4 transition-opacity",
          switching && "opacity-60",
        )}
      >
        {/* Only the directions that happened; never met says so in the header. */}
        {!neverMet ? (
          <section>
            <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
              Head to head
            </p>
            <div className="divide-y divide-line rounded-2xl border border-line bg-surface shadow-card">
              {met(data.aBats) ? (
                <DuelRow name={nameA} duel={data.aBats} />
              ) : null}
              {met(data.bBats) ? (
                <DuelRow name={nameB} duel={data.bBats} />
              ) : null}
            </div>
          </section>
        ) : null}

        <section>
          <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
            Side by side
          </p>
          <Butterfly a={a} b={b} />
        </section>
      </main>

      {picking ? (
        <ComparePicker
          // The list leaves out the other side, so a player never meets themself.
          playerId={picking === "a" ? otherId : userId}
          selectedId={picking === "a" ? userId : otherId}
          // Who the left player met most comes first; for the left side there
          // is no such list for the right player, so it is A to Z.
          met={picking === "b" ? data.met : []}
          onClose={() => setPicking(null)}
          onPick={(id) => {
            const side = picking;
            setPicking(null);
            if (side === "a" && String(id) !== String(userId)) go(id, otherId, null);
            if (side === "b" && String(id) !== String(otherId)) go(userId, id, null);
          }}
        />
      ) : null}
    </div>
  );
}
