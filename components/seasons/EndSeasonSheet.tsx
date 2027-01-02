"use client";

import { useAuth } from "@/components/providers/AuthProvider";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/utils";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

// Same cap the server holds (convex/seasons.ts SEASON_NAME_MAX).
const NAME_MAX = 40;

export function nextSeasonLabel(seasonCount: number) {
  return `Season-${String(seasonCount + 1).padStart(2, "0")}`;
}

/**
 * Ending a season, admin only. The main button ends this one and starts the
 * next in one step, so no match falls between seasons. "End without a new
 * season" is for a community taking a break. Either way you land on the
 * ended season's cards.
 */
export function EndSeasonSheet({
  open,
  seasonName,
  onClose,
}: {
  open: boolean;
  seasonName: string;
  onClose: () => void;
}) {
  const { token, activeOrgId, activeOrg } = useAuth();
  const router = useRouter();
  const rollover = useMutation(api.seasons.rollover);
  const endOnly = useMutation(api.seasons.end);
  const defaultName = nextSeasonLabel(activeOrg?.seasonCount ?? 0);
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState<"next" | "end" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setError(null);
    }
  }, [open, defaultName]);

  if (!open) return null;

  const nextName = name.trim() || defaultName;
  // Untouched default: let the server number it from the live seasons table,
  // in case this phone holds an old season count.
  const typedName = name.trim() && name.trim() !== defaultName ? name.trim() : undefined;

  async function run(kind: "next" | "end") {
    if (!token || !activeOrgId || busy) return;
    setBusy(kind);
    setError(null);
    try {
      const endedId =
        kind === "next"
          ? (await rollover({ token, orgId: activeOrgId, name: typedName })).endedId
          : await endOnly({ token, orgId: activeOrgId });
      onClose();
      router.push(`/seasons/${String(endedId)}/wrap`);
    } catch (e) {
      setError(errorMessage(e, "Could not end the season"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/40 sm:items-center">
      <div className="safe-bottom w-full max-w-sm px-4 sm:px-0">
        <div className="mb-4 rounded-2xl bg-surface p-5 shadow-card sm:mb-0">
          <p className="text-[15px] font-semibold text-ink">End {seasonName}?</p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            The caps go to today&apos;s leaders and the season cards open.
            All-time stays.
          </p>

          <div className="mt-4">
            <Input
              label="Next season"
              value={name}
              maxLength={NAME_MAX}
              placeholder={defaultName}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          {error ? <p className="mt-3 text-[13px] text-danger">{error}</p> : null}

          <Button
            fullWidth
            className="mt-4"
            disabled={busy !== null}
            onClick={() => void run("next")}
          >
            {busy === "next" ? "Ending…" : `End and start ${nextName}`}
          </Button>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={busy !== null} onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={() => void run("end")}
            >
              {busy === "end" ? "Ending…" : "Just end it"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
