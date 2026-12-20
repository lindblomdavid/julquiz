import { createClient } from "@supabase/supabase-js";

// Both values are public by design: all writes go through database functions
// that check a password, a host secret or a player secret.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://dtyzqwpzmrybucizucwt.supabase.co";
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_oOYSFy8tCTuiNdNHd3jl4Q_sWNjBV_f";

export const supabase = createClient(url, key, { auth: { persistSession: false } });

export type GameStatus = "lobby" | "question" | "reveal" | "finished";

export interface Game {
  id: string;
  status: GameStatus;
  current_index: number;
  question_count: number;
  question_started_at: string | null;
}

export interface Player {
  id: string;
  name: string;
  score: number;
  last_points: number;
  created_at: string;
}

export interface CurrentQuestion {
  idx: number;
  kind: "text" | "song";
  prompt: string;
  time_limit_seconds: number;
  answer: string | null;
  answered_count: number;
  pending_count: number;
  correct_count: number | null;
}

export interface RoundAnswer {
  answer_id: string;
  player_id: string;
  text_answer: string | null;
  is_correct: boolean | null;
  grade_source: "pending" | "auto" | "ai" | "check" | "host" | null;
  points: number | null;
  answer_ms: number | null;
}

export interface LeaderRow {
  player_id: string;
  name: string;
  score: number;
  last_points: number;
  correct_count: number;
  total_answer_ms: number;
}

export interface Question {
  id: string;
  position: number;
  kind: "text" | "song";
  prompt: string;
  answer: string;
  accepted_answers: string[];
  time_limit_seconds: number;
}

/** Throws the database's own (Swedish) error message. */
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export async function rpcOne<T>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const data = await rpc<T[] | T>(fn, args);
  if (Array.isArray(data)) return data[0] ?? null;
  return data ?? null;
}

export async function fetchGame(id: string): Promise<Game | null> {
  const { data, error } = await supabase
    .from("games")
    .select("id,status,current_index,question_count,question_started_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as Game | null;
}

export async function fetchPlayers(gameId: string): Promise<Player[]> {
  const { data, error } = await supabase
    .from("players")
    .select("id,name,score,last_points,created_at")
    .eq("game_id", gameId)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as Player[];
}

export async function submitAnswer(body: { player_id: string; player_secret: string; idx: number; text: string }) {
  const { error } = await supabase.functions.invoke("submit-answer", { body });
  if (error) {
    let message = "Kunde inte skicka svaret";
    try {
      const ctx = (error as { context?: Response }).context;
      const json = ctx ? await ctx.json() : null;
      if (json?.error) message = json.error;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
}
