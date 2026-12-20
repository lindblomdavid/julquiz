"use client";
import { useEffect, useRef, useState } from "react";
import { rpc, supabase } from "./supabase";

/** Milliseconds to add to Date.now() to get the database clock. */
let clockOffset = 0;
let clockSynced = false;

export async function syncClock() {
  if (clockSynced) return;
  try {
    const t0 = Date.now();
    const server = await rpc<string>("server_time");
    const t1 = Date.now();
    clockOffset = new Date(server).getTime() - (t0 + t1) / 2;
    clockSynced = true;
  } catch {
    /* fall back to the device clock */
  }
}

export const serverNow = () => Date.now() + clockOffset;

/** Re-renders every `ms` milliseconds. */
export function useTick(ms = 200) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** Seconds left of a question, from the database clock. */
export function secondsLeft(startedAt: string | null, limit: number) {
  if (!startedAt) return limit;
  const end = new Date(startedAt).getTime() + limit * 1000;
  return Math.max(0, (end - serverNow()) / 1000);
}

/**
 * Calls `load` on an interval and whenever the game or its players change
 * (realtime), so a dropped socket only slows things down. Reports connection
 * trouble when loads keep failing.
 */
export function usePoll(load: () => Promise<void>, deps: unknown[], gameId: string | null, ms = 1500) {
  const [offline, setOffline] = useState(false);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let alive = true;
    let failures = 0;
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await loadRef.current();
        failures = 0;
        if (alive) setOffline(false);
      } catch {
        failures += 1;
        if (alive && failures >= 3) setOffline(true);
      } finally {
        running = false;
      }
    };
    run();
    const t = setInterval(run, ms);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (gameId) {
      channel = supabase
        .channel(`game-${gameId}-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `id=eq.${gameId}` }, run)
        .on("postgres_changes", { event: "*", schema: "public", table: "players", filter: `game_id=eq.${gameId}` }, run)
        .subscribe();
    }
    return () => {
      alive = false;
      clearInterval(t);
      if (channel) supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, ms, ...deps]);

  return offline;
}

export function placeLabel(place: number) {
  return place === 1 || place === 2 ? `${place}:A` : `${place}:E`;
}
