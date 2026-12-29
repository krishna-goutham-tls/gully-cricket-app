"use client";

import { formatBg, type FormatKind } from "@/lib/formatColor";
import { cn } from "@/lib/utils";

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
 * screen, so the group picks the format before anything else.
 */
export function FormatTile({
  kind,
  note,
  onClick,
}: {
  kind: FormatKind;
  /** The community's last setting, e.g. "10 ov". Absent while it loads. */
  note?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-28 w-full items-center justify-between gap-3 rounded-2xl px-5 py-4 text-left text-bg shadow-card transition active:scale-[0.98]",
        formatBg(kind),
      )}
    >
      <span className="min-w-0">
        <span className="block text-2xl font-semibold tracking-tight">
          {WORD[kind]}
        </span>
        <span className="tabular mt-1 block text-[13px] font-semibold text-bg/70">
          {note ?? "\u00a0"}
        </span>
      </span>
      <FormatMark kind={kind} />
    </button>
  );
}
