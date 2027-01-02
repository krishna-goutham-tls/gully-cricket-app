"use client";

import { useAuth } from "@/components/providers/AuthProvider";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { isCreaseRefusal } from "@/lib/ballOutbox";
import { getOutbox, updateOutbox, useOutboxVersion, waitingMatchIds } from "@/lib/outboxStore";
import { errorMessage } from "@/lib/utils";
import { useMutation } from "convex/react";
import { useEffect } from "react";

/**
 * Sends the balls waiting in the scorer's outbox, oldest first, one at a time
 * per match. Mounted in the app layout, so it keeps sending after the scorer
 * leaves the pad. Convex holds a call while offline and sends it when signal
 * returns; nothing here polls or runs on a timer.
 */
export function OutboxSender() {
  const { token } = useAuth();
  const recordBall = useMutation(api.scoring.recordBall);
  const version = useOutboxVersion();

  useEffect(() => {
    if (!token) return;
    for (const matchId of waitingMatchIds()) {
      const s = getOutbox(matchId);
      const head = s.list[0];
      if (!head || s.inFlight || s.paused) continue;
      updateOutbox(matchId, { inFlight: head.id, error: null });
      const a = head.args;
      recordBall({
        token,
        matchId: matchId as Id<"matches">,
        runsBat: a.runsBat,
        extrasType: a.extrasType,
        extrasRuns: a.extrasRuns,
        isWicket: a.isWicket,
        wicketType: a.wicketType,
        playerOutId: a.playerOutId as Id<"users"> | undefined,
        fielderId: a.fielderId as Id<"users"> | undefined,
        clientBallId: head.id,
        afterBall: head.after,
      })
        .then(() => {
          const now = getOutbox(matchId);
          updateOutbox(matchId, {
            inFlight: null,
            list: now.list.filter((b) => b.id !== head.id),
          });
        })
        .catch((e) => {
          const now = getOutbox(matchId);
          const reason = errorMessage(e, "That ball didn’t register");
          if (!isCreaseRefusal(reason)) {
            // Keep every ball; the scorer retries from the pad.
            updateOutbox(matchId, {
              inFlight: null,
              paused: true,
              error: `${reason}. Balls are kept on this phone.`,
            });
            return;
          }
          // The crease moved on: this ball and the ones tapped after it
          // would land on a score that never happened.
          const at = now.list.findIndex((b) => b.id === head.id);
          const dropped = at < 0 ? 0 : now.list.length - at;
          updateOutbox(matchId, {
            inFlight: null,
            list: at < 0 ? now.list : now.list.slice(0, at),
            error:
              dropped > 1
                ? `${reason}. ${dropped} balls didn’t save — check the score and add them again.`
                : `${reason} — check the score and add it again.`,
          });
        });
    }
  }, [version, token, recordBall]);

  return null;
}
