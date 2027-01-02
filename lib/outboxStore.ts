/**
 * The scorer's outbox, shared by the score pad (which adds and takes back
 * balls) and `OutboxSender` (which sends them). The sender lives in the app
 * layout, so balls keep going out when the scorer leaves the pad.
 */
import { useSyncExternalStore } from "react";
import { loadOutbox, OUTBOX_PREFIX, saveOutbox, type OutboxBall } from "./ballOutbox";

export type OutboxState = {
  list: OutboxBall[];
  /** The ball on its way to the server now. It can no longer be taken back. */
  inFlight: string | null;
  /** Set when the server refused a ball for a reason that is not the crease. */
  error: string | null;
  /** Sending stops after such a refusal until the scorer retries. */
  paused: boolean;
};

const EMPTY: OutboxState = { list: [], inFlight: null, error: null, paused: false };
const states = new Map<string, OutboxState>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  listeners.forEach((l) => l());
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getOutbox(matchId: string): OutboxState {
  let s = states.get(matchId);
  if (!s) {
    if (typeof window === "undefined") return EMPTY;
    s = { ...EMPTY, list: loadOutbox(matchId) };
    states.set(matchId, s);
  }
  return s;
}

export function updateOutbox(matchId: string, change: Partial<OutboxState>) {
  const prev = getOutbox(matchId);
  const next = { ...prev, ...change };
  states.set(matchId, next);
  if (change.list) saveOutbox(matchId, change.list);
  emit();
}

/** Matches with balls still waiting: those seen this session and those saved on the phone. */
export function waitingMatchIds(): string[] {
  const ids = new Set<string>();
  states.forEach((s, id) => {
    if (s.list.length > 0) ids.add(id);
  });
  try {
    const ls = window.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k?.startsWith(OUTBOX_PREFIX)) ids.add(k.slice(OUTBOX_PREFIX.length));
    }
  } catch {
    /* no storage */
  }
  return Array.from(ids).filter((id) => getOutbox(id).list.length > 0);
}

export function useOutbox(matchId: string): OutboxState {
  return useSyncExternalStore(
    subscribe,
    () => getOutbox(matchId),
    () => EMPTY,
  );
}

/** Changes whenever any outbox changes; for the sender. */
export function useOutboxVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}
