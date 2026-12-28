/**
 * One colour per kind of match, so a glance tells ODI, Test and Individuals
 * apart. Used on the score pad and watch headers, Home's live card and the
 * format tiles; nowhere else. Tokens are in tailwind.config.ts, uses in
 * design-bible.md. Cream text (`text-bg`, `/70` or stronger) and gold marks
 * read on all three.
 */
export type FormatKind = "odi" | "test" | "individuals";

/** Individuals wins over the stored format, which is "limited" for it. */
export function formatKind(m: {
  format?: "limited" | "test";
  individuals?: unknown;
}): FormatKind {
  if (m.individuals) return "individuals";
  return m.format === "test" ? "test" : "odi";
}

const BG: Record<FormatKind, string> = {
  odi: "bg-odi",
  test: "bg-ink",
  individuals: "bg-indiv",
};

export function formatBg(kind: FormatKind): string {
  return BG[kind];
}
