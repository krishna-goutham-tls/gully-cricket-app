"use client";

import { formatBg, type FormatKind } from "@/lib/formatColor";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";

const WORD: Record<FormatKind, string> = {
  odi: "ODI",
  test: "TEST",
  individuals: "INDIVIDUALS",
};

/**
 * The format as a picture: a pair of bars is one innings for each side (ODI
 * one pair, Test two), and one bar is one batter at a time (Individuals).
 */
function FormatMark({ kind }: { kind: FormatKind }) {
  const pairs = kind === "test" ? 2 : 1;
  const bars = kind === "individuals" ? 1 : 2;
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-2.5">
      {Array.from({ length: pairs }, (_, p) => (
        <span key={p} className="flex gap-1">
          {Array.from({ length: bars }, (_, b) => (
            <span key={b} className="h-7 w-1.5 rounded-full bg-accent" />
          ))}
        </span>
      ))}
    </span>
  );
}

/**
 * One format, filled with its colour. New match stacks three as its first
 * screen; Switch format on the pad shows two side by side (`compact`).
 */
export function FormatTile({
  kind,
  note,
  compact,
  selected,
  current,
  disabled,
  onClick,
}: {
  kind: FormatKind;
  /** The community's last setting, e.g. "10 ov". Absent while it loads. */
  note?: string;
  compact?: boolean;
  /** Picked in a sheet, waiting for its button. */
  selected?: boolean;
  /** What the match is now. */
  current?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={compact ? !!selected : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-2xl text-left text-bg shadow-card transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40",
        formatBg(kind),
        compact ? "min-h-16 px-4 py-3" : "min-h-28 px-5 py-4",
        selected && "ring-2 ring-accent ring-offset-2 ring-offset-surface",
      )}
    >
      <span className="min-w-0">
        <span
          className={cn(
            "flex items-center gap-1.5 font-semibold tracking-tight",
            compact ? "text-xl" : "text-2xl",
          )}
        >
          {WORD[kind]}
          {current ? (
            <Check aria-label="Now" className="h-5 w-5 text-accent" strokeWidth={3} />
          ) : null}
        </span>
        {compact ? null : (
          <span className="tabular mt-1 block text-[13px] font-semibold text-bg/70">
            {note ?? "\u00a0"}
          </span>
        )}
      </span>
      <FormatMark kind={kind} />
    </button>
  );
}
