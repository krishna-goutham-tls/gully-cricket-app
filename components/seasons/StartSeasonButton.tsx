"use client";

import { useAuth } from "@/components/providers/AuthProvider";
import { nextSeasonLabel } from "@/components/seasons/EndSeasonSheet";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/utils";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Start the next season when none is running (after "Just end it", or a
 * community's first). Admin only; callers check before they render it.
 */
export function StartSeasonButton({
  className,
  variant = "primary",
}: {
  className?: string;
  variant?: "primary" | "secondary";
}) {
  const { token, activeOrgId, activeOrg } = useAuth();
  const router = useRouter();
  const start = useMutation(api.seasons.start);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = nextSeasonLabel(activeOrg?.seasonCount ?? 0);

  async function run() {
    if (!token || !activeOrgId) return;
    setBusy(true);
    setError(null);
    try {
      const id = await start({ token, orgId: activeOrgId });
      setOpen(false);
      router.push(`/seasons/${String(id)}`);
    } catch (e) {
      setError(errorMessage(e, "Could not start the season"));
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={className}>
      <Button variant={variant} fullWidth onClick={() => setOpen(true)}>
        Start {name}
      </Button>
      {error ? <p className="mt-2 text-[13px] text-danger">{error}</p> : null}
      <ConfirmDialog
        open={open}
        title={`Start ${name}?`}
        description="A fresh board from today. All-time stays."
        confirmLabel="Start season"
        busy={busy}
        onConfirm={() => void run()}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}
