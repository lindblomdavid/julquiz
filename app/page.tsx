"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Stamp } from "@/components/Stamp";
import { Verdict } from "@/components/Verdict";
import { OfflineBar } from "@/components/OfflineBar";
import { TimerBar } from "@/components/TimerBar";
import { placeLabel, secondsLeft, syncClock, usePoll, useTick } from "@/lib/hooks";
import {
  fetchGame, fetchPlayers, rpc, rpcOne, submitAnswer,
  type CurrentQuestion, type Game, type LeaderRow, type Player,
} from "@/lib/supabase";

const STORE = "julquiz-player";

interface Me { gameId: string; playerId: string; secret: string; name: string }

interface MyAnswer { text_answer: string | null; is_correct: boolean | null; points: number | null; facit: string | null }

function loadMe(): Me | null {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "null"); } catch { return null; }
}

export default function PlayerPage() {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [activeGame, setActiveGame] = useState<Game | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);

  useEffect(() => {
    setMe(loadMe());
    setReady(true);
    syncClock();
  }, []);

  const load = useCallback(async () => {
    const active = await rpcOne<Game>("get_active_game");
    setActiveGame(active);
    if (me) {
      const g = await fetchGame(me.gameId);
      // A new quiz has started since this phone joined: join again.
      if (!g || (g.status === "finished" && active && active.id !== me.gameId)) {
        localStorage.removeItem(STORE);
        setMe(null);
        setGame(null);
        return;
      }
      setGame(g);
      setPlayers(await fetchPlayers(me.gameId));
    }
  }, [me]);

  const offline = usePoll(load, [load], me?.gameId ?? activeGame?.id ?? null, 1500);

  if (!ready) return <main className="mobile" />;

  const myIndex = me ? players.findIndex((p) => p.id === me.playerId) : -1;

  let body: React.ReactNode;
  if (!me) {
    body = <Join activeGame={activeGame} onJoined={(m) => { localStorage.setItem(STORE, JSON.stringify(m)); setMe(m); }} />;
  } else if (!game || game.status === "lobby") {
    body = <Waiting name={me.name} n={Math.max(0, myIndex)} />;
  } else if (game.status === "question") {
    body = <Answer key={game.current_index} me={me} game={game} />;
  } else if (game.status === "reveal") {
    body = <Result key={game.current_index} me={me} game={game} />;
  } else {
    body = <Final me={me} game={game} n={Math.max(0, myIndex)} />;
  }

  return (
    <main className="mobile">
      <OfflineBar show={offline} />
      {body}
    </main>
  );
}

function Join({ activeGame, onJoined }: { activeGame: Game | null; onJoined: (m: Me) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError("Skriv ett namn först"); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await rpcOne<{ game_id: string; player_id: string; player_secret: string }>("join_game", { p_name: name });
      if (!r) throw new Error("Kunde inte gå med");
      onJoined({ gameId: r.game_id, playerId: r.player_id, secret: r.player_secret, name: name.trim() });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const started = activeGame && activeGame.status !== "lobby";

  return (
    <>
      <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
        {[0, 1, 2, 3].map((n) => <Stamp key={n} n={n} size={40} tilt={[-4, 3, -2, 4][n]} />)}
      </div>
      <h1 className="display" style={{ fontSize: 104, lineHeight: 0.84, fontWeight: 800, textTransform: "uppercase", marginTop: 28 }}>Julquiz</h1>
      {!activeGame ? (
        <p style={{ marginTop: 28, fontSize: 20, lineHeight: 1.4 }}>
          Inget quiz är igång just nu. Den här sidan uppdateras av sig själv när quizledaren startar.
        </p>
      ) : (
        <form onSubmit={join} style={{ marginTop: 32, display: "flex", flexDirection: "column", gap: 10 }}>
          <label htmlFor="namn" className="label" style={{ fontSize: 22 }}>Ditt namn</label>
          <input
            id="namn" className="mobile-input" type="text" value={name} maxLength={16}
            autoComplete="off" enterKeyHint="go"
            onChange={(e) => { setName(e.target.value); setError(null); }}
            aria-invalid={!!error} aria-describedby={error ? "namn-fel" : undefined}
          />
          {error && <p id="namn-fel" className="field-error">{error}</p>}
          {started && !error && (
            <p className="muted" style={{ fontSize: 16 }}>Quizet har redan börjat. Du är med från nästa fråga.</p>
          )}
          <button className="btn" type="submit" disabled={busy} style={{ marginTop: 14, width: "100%" }}>Gå med</button>
        </form>
      )}
    </>
  );
}

function Waiting({ name, n }: { name: string; n: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 20, marginTop: 24 }}>
      <Stamp n={n} size={120} tilt={-3} className="land" />
      <h1 className="display" style={{ fontSize: 72, lineHeight: 0.9, fontWeight: 800, textTransform: "uppercase" }}>Du är med</h1>
      <p className="hand" style={{ fontSize: 36, lineHeight: 1 }}>{name}</p>
      <p style={{ fontSize: 20, lineHeight: 1.4 }}>Titta på storskärmen. Quizet börjar snart.</p>
    </div>
  );
}

function Answer({ me, game }: { me: Me; game: Game }) {
  useTick(250);
  const idx = game.current_index;
  const [q, setQ] = useState<CurrentQuestion | null>(null);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const sentRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Re-read on every game update: the host may have added time.
  useEffect(() => {
    let alive = true;
    rpcOne<CurrentQuestion>("get_current_question", { p_game: game.id })
      .then((cq) => { if (alive && cq && cq.idx === idx) setQ(cq); })
      .catch(() => {});
    return () => { alive = false; };
  }, [game, idx]);

  useEffect(() => {
    let alive = true;
    (async () => {
      // After a reload: have I already answered this one?
      const mine = await rpcOne<MyAnswer>("get_my_answer", { p_player: me.playerId, p_secret: me.secret, p_idx: idx });
      if (alive && mine?.text_answer != null) { setSent(true); sentRef.current = true; setText(mine.text_answer); }
    })().catch(() => {});
    return () => { alive = false; };
  }, [game.id, idx, me.playerId, me.secret]);

  useEffect(() => { if (q) inputRef.current?.focus(); }, [q]);

  const send = useCallback(async (value: string) => {
    if (sentRef.current || !value.trim()) return;
    sentRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await submitAnswer({ player_id: me.playerId, player_secret: me.secret, idx, text: value });
      setSent(true);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes("redan svarat")) { setSent(true); }
      else { sentRef.current = false; setError(msg); }
    } finally {
      setBusy(false);
    }
  }, [idx, me.playerId, me.secret]);

  const limit = q?.time_limit_seconds ?? 30;
  const waiting = !game.question_started_at;
  const left = secondsLeft(game.question_started_at, limit);

  // Time is (almost) up with text in the field: send it so it arrives before the question closes.
  useEffect(() => {
    if (q && !waiting && left <= 0.4 && !sentRef.current && textRef.current.trim()) send(textRef.current);
  }, [left, q, send, waiting]);

  if (!q) return <p style={{ marginTop: 40, fontSize: 20 }}>Hämtar frågan …</p>;

  return (
    <>
      <TimerBar fraction={left / limit} height="10px" />
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginTop: 12 }}>
        <p className="label muted" style={{ fontSize: 22, marginBottom: 6 }}>Fråga {idx + 1} av {game.question_count}</p>
        <p role="timer" aria-label={`${Math.ceil(left)} sekunder kvar`} className="display num"
          style={{ fontSize: 72, lineHeight: 0.8, fontWeight: 800, color: "var(--red)" }}>{Math.ceil(left)}</p>
      </div>
      <h1 className="display" style={{ marginTop: 24, fontSize: q.prompt.length > 110 ? 30 : 40, lineHeight: 1.05, fontWeight: 700, textWrap: "balance" }}>
        {q.prompt}
      </h1>
      <form onSubmit={(e) => { e.preventDefault(); send(text); }} style={{ marginTop: 28, display: "flex", flexDirection: "column", gap: 10 }}>
        <label htmlFor="svar" className="label" style={{ fontSize: 22 }}>Ditt svar</label>
        <input
          id="svar" ref={inputRef} className="mobile-input" type="text" value={text} maxLength={60}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="send"
          disabled={sent || busy || left <= 0} onChange={(e) => setText(e.target.value)}
        />
        {error && <p className="field-error">{error}</p>}
        <button className="btn" type="submit" disabled={waiting || sent || busy || !text.trim() || left <= 0} style={{ marginTop: 14, width: "100%" }}>
          {busy ? "Skickar …" : "Skicka svar"}
        </button>
      </form>
      <p className="muted" style={{ marginTop: 16, fontSize: 16, lineHeight: 1.4 }}>
        {sent ? "Svaret är skickat. Väntar på de andra."
          : waiting ? "Lyssna! Tiden startar när quizledaren startar låten."
          : left <= 0 ? "Tiden är slut."
          : "Du kan bara svara en gång. Små stavfel gör inget."}
      </p>
    </>
  );
}

function Result({ me, game }: { me: Me; game: Game }) {
  const idx = game.current_index;
  const [mine, setMine] = useState<MyAnswer | null>(null);
  const [board, setBoard] = useState<LeaderRow[]>([]);

  // Poll so a changed verdict from the host shows up right away.
  usePoll(async () => {
    const [a, b] = await Promise.all([
      rpcOne<MyAnswer>("get_my_answer", { p_player: me.playerId, p_secret: me.secret, p_idx: idx }),
      rpc<LeaderRow[]>("get_leaderboard", { p_game: game.id }),
    ]);
    setMine(a);
    setBoard(b ?? []);
  }, [idx], null, 1500);

  if (!mine) return <p style={{ marginTop: 40, fontSize: 20 }}>Hämtar resultatet …</p>;

  const place = board.findIndex((r) => r.player_id === me.playerId) + 1;
  const total = board.find((r) => r.player_id === me.playerId)?.score ?? 0;
  const answered = mine.text_answer != null && mine.text_answer !== "";
  const graded = mine.is_correct !== null;
  const right = mine.is_correct === true;
  const pts = mine.points ?? 0;
  const bonus = Math.max(0, pts - 800);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 24 }}>
      {!answered ? (
        <h1 className="display" style={{ fontSize: 72, lineHeight: 0.9, fontWeight: 800, textTransform: "uppercase" }}>Tiden tog slut</h1>
      ) : (
        <div style={{ padding: "12px 0" }}>
          <Verdict kind={!graded ? "pending" : right ? "right" : "wrong"} size={graded ? 132 : 72} tilt={-6} />
        </div>
      )}
      {answered && (
        <div>
          <p className="label muted" style={{ fontSize: 20 }}>Du svarade</p>
          <p className="hand" style={{ fontSize: 36, lineHeight: 1.1, overflowWrap: "anywhere" }}>{mine.text_answer}</p>
        </div>
      )}
      {(!right || !answered) && mine.facit && (
        <div>
          <p className="label muted" style={{ fontSize: 20 }}>Rätt svar var</p>
          <p className="hand" style={{ fontSize: 36, lineHeight: 1.1, color: "var(--green)" }}>{mine.facit}</p>
        </div>
      )}
      {right && (
        <div>
          <p className="display num" style={{ fontSize: 56, lineHeight: 0.9, fontWeight: 800, color: "var(--green)", textTransform: "uppercase" }}>+{pts} poäng</p>
          <p className="muted" style={{ fontSize: 18, marginTop: 6 }}>800 för rätt svar och {bonus} för snabbheten</p>
        </div>
      )}
      <div style={{ borderTop: "4px solid var(--ink)", paddingTop: 16, display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <p className="caps" style={{ fontSize: 34 }}>{place > 0 ? `Du ligger ${placeLabel(place)}` : ""}</p>
        <p className="caps num" style={{ fontSize: 34 }}>{total} p</p>
      </div>
      <p className="muted" style={{ fontSize: 16 }}>Titta på storskärmen. Nästa fråga kommer snart.</p>
    </div>
  );
}

function Final({ me, game, n }: { me: Me; game: Game; n: number }) {
  const [board, setBoard] = useState<LeaderRow[]>([]);
  useEffect(() => {
    rpc<LeaderRow[]>("get_leaderboard", { p_game: game.id }).then((b) => setBoard(b ?? [])).catch(() => {});
  }, [game.id]);
  const place = board.findIndex((r) => r.player_id === me.playerId) + 1;
  const row = board.find((r) => r.player_id === me.playerId);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 24 }}>
      <Stamp n={n} size={96} tilt={-3} />
      <h1 className="display" style={{ fontSize: 80, lineHeight: 0.86, fontWeight: 800, textTransform: "uppercase" }}>
        {place > 0 ? `Du kom ${placeLabel(place)}` : "Quizet är slut"}
      </h1>
      {row && (
        <>
          <p className="display num" style={{ fontSize: 56, lineHeight: 0.9, fontWeight: 800, color: "var(--red)" }}>{row.score} poäng</p>
          <p style={{ fontSize: 20 }}>{row.correct_count} av {game.question_count} rätt</p>
        </>
      )}
      <div className="envelope" style={{ marginTop: 12 }}>
        <div style={{ padding: "20px 22px" }}>
          <p className="caps" style={{ fontSize: 30, lineHeight: 1 }}>God jul!</p>
          <p style={{ fontSize: 18, lineHeight: 1.4, marginTop: 8 }}>Tack för att du var med. Topplistan syns på storskärmen.</p>
        </div>
      </div>
    </div>
  );
}
