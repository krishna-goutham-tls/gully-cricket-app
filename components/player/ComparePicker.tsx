"use client";

import { useAuth } from "@/components/providers/AuthProvider";
import { TruncText } from "@/components/ui/TruncText";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Check, X } from "lucide-react";
import { useMemo, useState } from "react";

/** Past this many players a thumb scroll stops being quicker than typing a name. */
const SEARCH_FROM = 8;

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Who to put against this player. The people they have met most come first,
 * then everyone else A to Z. Juniors are never in it; visitors only when the
 * community shows them on Leaders.
 */
export function ComparePicker({
  playerId,
  selectedId,
  met,
  onPick,
  onClose,
}: {
  playerId: Id<"users">;
  selectedId?: Id<"users">;
  /** Balls this player has met each opponent, batting and bowling. */
  met: Array<{ userId: string; balls: number }>;
  onPick: (userId: Id<"users">) => void;
  onClose: () => void;
}) {
  const { token, activeOrgId, features } = useAuth();
  const [search, setSearch] = useState("");
  const players = useQuery(
    api.players.listOrgPlayers,
    token && activeOrgId ? { token, orgId: activeOrgId } : "skip",
  );

  const rows = useMemo(() => {
    const balls = new Map<string, number>();
    for (const m of met) balls.set(m.userId, (balls.get(m.userId) ?? 0) + m.balls);
    return (players ?? [])
      .filter(
        (p) =>
          String(p.userId) !== String(playerId) &&
          !p.playerTags.includes("junior") &&
          (features.visitorsOnLeaders || !p.playerTags.includes("visitor")),
      )
      .map((p) => ({ ...p, balls: balls.get(String(p.userId)) ?? 0 }))
      .sort(
        (x, y) =>
          y.balls - x.balls || x.displayName.localeCompare(y.displayName),
      );
  }, [players, met, playerId, features.visitorsOnLeaders]);

  const q = search.trim().toLowerCase();
  const shown = q
    ? rows.filter((p) => p.displayName.toLowerCase().includes(q))
    : rows;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Compare with"
        className="flex max-h-[85dvh] w-full max-w-md flex-col rounded-t-2xl bg-surface pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lift sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            Compare with
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-mr-2 flex h-11 w-11 items-center justify-center rounded-lg text-muted active:bg-bg"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {rows.length > SEARCH_FROM ? (
          <div className="relative px-4 pt-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search players"
              className="min-h-12 w-full rounded-xl border border-line bg-surface pl-4 pr-12 text-[16px] text-ink outline-none placeholder:text-faint focus:border-accent"
            />
            {search ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute right-4 top-2 flex h-12 w-12 items-center justify-center rounded-xl text-muted active:bg-ink/[0.04]"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2">
          {players === undefined ? (
            <div className="flex justify-center py-10">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
            </div>
          ) : shown.length === 0 ? (
            <p className="px-2 py-8 text-center text-[13px] text-muted">
              {q ? "Nobody by that name" : "Nobody to compare with yet"}
            </p>
          ) : (
            shown.map((p) => {
              const on = String(p.userId) === String(selectedId);
              return (
                <button
                  key={String(p.userId)}
                  type="button"
                  onClick={() => onPick(p.userId)}
                  aria-current={on}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left active:bg-bg"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink/[0.06] text-[13px] font-semibold text-ink">
                    {initials(p.displayName)}
                  </span>
                  <TruncText
                    lines={2}
                    className="flex-1 text-[15px] font-semibold text-ink"
                  >
                    {p.displayName}
                  </TruncText>
                  {p.balls > 0 ? (
                    <span className="tabular shrink-0 text-[13px] text-muted">
                      {p.balls} ball{p.balls === 1 ? "" : "s"}
                    </span>
                  ) : null}
                  {on ? (
                    <Check className="h-4 w-4 shrink-0 text-accent-deep" />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
