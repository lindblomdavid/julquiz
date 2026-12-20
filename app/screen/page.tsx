"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Stamp, tiltFor } from "@/components/Stamp";
import { Verdict, verdictOf } from "@/components/Verdict";
import { OfflineBar } from "@/components/OfflineBar";
import { TimerBar } from "@/components/TimerBar";
import { secondsLeft, syncClock, usePoll, useTick } from "@/lib/hooks";
import {
  fetchGame, fetchPlayers, rpc, rpcOne,
  type CurrentQuestion, type Game, type LeaderRow, type Player, type RoundAnswer,
} from "@/lib/supabase";

const HOST = "julquiz-host";
const ADMIN = "julquiz-admin";

interface Host { gameId: string; secret: string }

const r = (px: number) => `${px / 16}rem`;

export default function ScreenPage() {
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  const [host, setHost] = useState<Host | null>(null);

  // 1rem = 16px of the 1440x810 drawing, scaled to the window.
  useEffect(() => {
    const el = document.documentElement;
    const prev = el.style.fontSize;
    el.style.fontSize = "min(calc(100vw / 90), calc(100vh / 50.625))";
    setPassword(localStorage.getItem(ADMIN));
    try { setHost(JSON.parse(localStorage.getItem(HOST) ?? "null")); } catch { /* ignore */ }
    setReady(true);
    syncClock();
    return () => { el.style.fontSize = prev; };
  }, []);

  const newGame = useCallback(async (pw: string) => {
    const g = await rpcOne<{ game_id: string; host_secret: string }>("create_game", { p_password: pw });
    if (!g) throw new Error("Kunde inte skapa quizet");
    const h = { gameId: g.game_id, secret: g.host_secret };
    localStorage.setItem(HOST, JSON.stringify(h));
    setHost(h);
  }, []);

  if (!ready) return <main className="screen" />;
  if (!password) {
    return <Login onLogin={async (pw) => {
      await rpc("admin_login", { p_password: pw });
      localStorage.setItem(ADMIN, pw);
      setPassword(pw);
    }} />;
  }
  if (!host) return <Start onStart={() => newGame(password)} />;
  return <HostView host={host} onNewGame={() => newGame(password)} />;
}

function Login({ onLogin }: { onLogin: (pw: string) => Promise<void> }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <main className="screen" style={{ justifyContent: "center", gap: r(28) }}>
      <h1 className="display" style={{ fontSize: r(176), lineHeight: 0.84, fontWeight: 800, textTransform: "uppercase" }}>Julquiz</h1>
      <form style={{ display: "flex", gap: r(20), alignItems: "flex-end" }}
        onSubmit={async (e) => { e.preventDefault(); try { await onLogin(pw); } catch (err) { setError((err as Error).message); } }}>
        <div style={{ display: "flex", flexDirection: "column", gap: r(8) }}>
          <label htmlFor="kod" className="label" style={{ fontSize: r(26) }}>Quizledarens kod</label>
          <input id="kod" type="password" value={pw} onChange={(e) => { setPw(e.target.value); setError(null); }} autoFocus
            className="mobile-input" style={{ width: r(420), fontSize: r(36), height: r(72) }} />
        </div>
        <button className="btn" type="submit" style={{ fontSize: r(34), minHeight: r(72) }}>Logga in</button>
      </form>
      {error && <p className="field-error" style={{ fontSize: r(24) }}>{error}</p>}
    </main>
  );
}

function Start({ onStart }: { onStart: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <main className="screen" style={{ justifyContent: "center", gap: r(28) }}>
      <h1 className="display" style={{ fontSize: r(176), lineHeight: 0.84, fontWeight: 800, textTransform: "uppercase" }}>Julquiz</h1>
      <div>
        <button className="btn" style={{ fontSize: r(34), minHeight: r(72) }} autoFocus
          onClick={() => onStart().catch((e) => setError((e as Error).message))}>Öppna lobbyn</button>
      </div>
      {error && <p className="field-error" style={{ fontSize: r(24) }}>{error}</p>}
      <p className="muted" style={{ fontSize: r(22) }}>Frågorna redigerar du på <a href="/admin">/admin</a>.</p>
    </main>
  );
}

function HostView({ host, onNewGame }: { host: Host; onNewGame: () => Promise<void> }) {
  const [game, setGame] = useState<Game | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [q, setQ] = useState<CurrentQuestion | null>(null);
  const [answers, setAnswers] = useState<RoundAnswer[]>([]);
  const [board, setBoard] = useState<LeaderRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const g = await fetchGame(host.gameId);
    setGame(g);
    if (!g) return;
    const [ps, lb] = await Promise.all([fetchPlayers(g.id), rpc<LeaderRow[]>("get_leaderboard", { p_game: g.id })]);
    setPlayers(ps);
    setBoard(lb ?? []);
    if (g.status === "question" || g.status === "reveal") {
      const [cq, ra] = await Promise.all([
        rpcOne<CurrentQuestion>("get_current_question", { p_game: g.id }),
        rpc<RoundAnswer[]>("get_round_answers", { p_game: g.id }),
      ]);
      setQ(cq);
      setAnswers(ra ?? []);
    } else {
      setQ(null);
      setAnswers([]);
    }
  }, [host.gameId]);

  const offline = usePoll(load, [load], host.gameId, 1000);

  const act = useCallback(async (fn: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await rpc(fn, { p_game: host.gameId, p_secret: host.secret });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }, [busy, host.gameId, host.secret, load]);

  // Closing a question must never be skipped because another action is running,
  // so it has its own in-flight guard and is retried by the question view.
  const revealing = useRef(false);
  const reveal = useCallback(async () => {
    if (revealing.current) return false;
    revealing.current = true;
    try {
      await rpc("host_reveal", { p_game: host.gameId, p_secret: host.secret });
      await load();
      return true;
    } catch {
      return false;
    } finally {
      revealing.current = false;
    }
  }, [host.gameId, host.secret, load]);

  const indexOf = (playerId: string) => players.findIndex((p) => p.id === playerId);

  let view: React.ReactNode = null;
  let primary: { label: string; onClick: () => void; disabled: boolean } | null = null;
  let addTime: (() => void) | null = null;

  if (!game) {
    view = <p style={{ fontSize: r(28) }}>Hämtar quizet …</p>;
  } else if (game.status === "lobby") {
    view = <Lobby players={players} count={game.question_count} />;
    primary = { label: "Starta quizet", onClick: () => act("host_next"), disabled: players.length === 0 || busy };
  } else if (game.status === "question" && q && q.idx === game.current_index) {
    view = <QuestionView key={game.current_index} game={game} q={q} players={players} answers={answers} onTimeUp={reveal} />;
    if (!game.question_started_at) {
      primary = { label: "Starta tiden", onClick: () => act("host_start_timer"), disabled: busy };
    } else if (secondsLeft(game.question_started_at, q.time_limit_seconds) > 0) {
      addTime = async () => {
        try {
          await rpc("host_add_time", { p_game: host.gameId, p_secret: host.secret, p_seconds: 10 });
          await load();
        } catch (err) { setError((err as Error).message); }
      };
    }
  } else if (game.status === "reveal" && q) {
    const last = game.current_index + 1 >= game.question_count;
    // Wait for grading, but never more than a few seconds: a lost grading must not block the quiz.
    const pending = answers.some((a) => a.grade_source === "pending")
      && secondsLeft(game.question_started_at, q.time_limit_seconds + 8) > 0;
    view = <Reveal key={game.current_index} host={host} q={q} answers={answers} board={board} indexOf={indexOf} onChanged={load} />;
    primary = { label: last ? "Visa slutställning" : "Nästa fråga", onClick: () => act("host_next"), disabled: pending || busy };
  } else if (game.status === "finished") {
    view = <Final board={board} indexOf={indexOf} count={game.question_count} />;
    primary = { label: "Spela igen", onClick: () => { onNewGame().catch((e) => setError((e as Error).message)); }, disabled: busy };
  }

  const canEnd = !!game && game.status !== "finished";
  const endQuiz = () => {
    if (!window.confirm("Är du säker på att du vill avsluta quizet?\n\nDet går inte att ångra. Slutställningen visas med poängen hittills.")) return;
    act("host_finish");
  };

  // Space or Enter moves on.
  const primaryRef = useRef(primary);
  primaryRef.current = primary;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " && e.key !== "Enter") return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "BUTTON" || t.tagName === "TEXTAREA") return;
      const p = primaryRef.current;
      if (p && !p.disabled) { e.preventDefault(); p.onClick(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <main className="screen">
      <OfflineBar show={offline} />
      {view}
      {canEnd && (
        <button className="end-quiz" onClick={endQuiz} disabled={busy}
          style={{ position: "absolute", left: r(24), bottom: r(16), fontSize: r(16) }}>
          Avsluta quiz
        </button>
      )}
      {(primary || error || addTime) && (
        <div style={{ position: "absolute", right: r(64), bottom: addTime ? r(118) : r(40), display: "flex", alignItems: "center", gap: r(20) }}>
          {error && <p className="field-error" style={{ fontSize: r(22) }}>{error}</p>}
          {addTime && (
            <button className="btn btn-secondary" onClick={addTime}
              style={{ fontSize: r(26), minHeight: r(56), padding: `${r(6)} ${r(24)}`, borderWidth: r(4), background: "var(--paper)" }}>
              +10 sekunder
            </button>
          )}
          {primary && (
            <button className="btn" onClick={primary.onClick} disabled={primary.disabled}
              style={{ fontSize: r(34), minHeight: r(72), padding: `${r(10)} ${r(40)}`, borderWidth: r(4) }}>
              {primary.label}
            </button>
          )}
        </div>
      )}
    </main>
  );
}

function Lobby({ players, count }: { players: Player[]; count: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => setUrl(window.location.origin), []);
  const shown = url.replace(/^https?:\/\//, "");
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: r(72), flexGrow: 1 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: r(28) }}>
        <div>
          <h1 className="display" style={{ fontSize: r(176), lineHeight: 0.84, fontWeight: 800, textTransform: "uppercase" }}>Julquiz</h1>
          <p style={{ marginTop: r(20), fontSize: r(28), lineHeight: 1.3, fontWeight: 500, maxWidth: r(540) }}>
            {count} frågor. Skriv svaret på mobilen. Snabba svar ger lite extra.
          </p>
        </div>
        <div className="envelope" style={{ padding: r(10) }}>
          <div style={{ padding: `${r(26)} ${r(28)}`, display: "flex", flexDirection: "column", gap: r(18) }}>
            <div style={{ display: "flex", gap: r(28), alignItems: "center" }}>
              <div style={{ width: r(172), height: r(172), flex: "none", border: `${r(4)} solid var(--ink)`, padding: r(10), background: "var(--card)" }}>
                {url && <QRCodeSVG value={url} size={256} style={{ width: "100%", height: "100%" }} bgColor="#FFFCF4" fgColor="#1D1A16" />}
              </div>
              <div>
                <p className="display" style={{ fontSize: r(52), lineHeight: 0.95, fontWeight: 800, textTransform: "uppercase" }}>Gå med på mobilen</p>
                <p className="muted" style={{ marginTop: r(12), fontSize: r(24), lineHeight: 1.3 }}>Skanna koden eller skriv in adressen.</p>
              </div>
            </div>
            <p style={{ fontSize: r(shown.length > 28 ? 26 : 34), fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{shown}</p>
          </div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: r(32), paddingTop: r(14) }}>
        <h2 className="display" style={{ paddingBottom: r(12), borderBottom: `${r(4)} solid var(--ink)`, fontSize: r(60), lineHeight: 1, fontWeight: 800, textTransform: "uppercase" }}>
          {players.length === 0 ? "Ingen är med än" : `${players.length} är med`}
        </h2>
        {players.length === 0 ? (
          <p className="muted" style={{ fontSize: r(26) }}>Ingen har gått med än.</p>
        ) : (
          <ul style={{ display: "flex", flexWrap: "wrap", gap: `${r(32)} ${r(28)}` }}>
            {players.map((p, n) => (
              <li key={p.id} className="land" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: r(10), width: r(132) }}>
                <Stamp n={n} size={112} rem tilt={tiltFor(n)} />
                <span className="hand" style={{ fontSize: r(34), lineHeight: 1, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
              </li>
            ))}
          </ul>
        )}
        {players.length > 0 && <p className="muted" style={{ fontSize: r(26) }}>Väntar på fler …</p>}
      </div>
    </div>
  );
}

function questionSize(text: string) {
  if (text.length > 150) return 68;
  if (text.length > 90) return 84;
  return 100;
}

function QuestionView({ game, q, players, answers, onTimeUp }: {
  game: Game; q: CurrentQuestion; players: Player[]; answers: RoundAnswer[]; onTimeUp: () => Promise<boolean>;
}) {
  useTick(200);
  const left = secondsLeft(game.question_started_at, q.time_limit_seconds);
  const answered = new Set(answers.map((a) => a.player_id));
  const everyone = players.length > 0 && players.every((p) => answered.has(p.id));

  // Close the question when time is up (with a short grace for answers in flight) or everyone has answered.
  // Retried on every tick until it succeeds, so one failed call cannot leave the screen stuck.
  const done = useRef(false);
  const waiting = !game.question_started_at;
  const graceOver = !waiting && secondsLeft(game.question_started_at, q.time_limit_seconds + 0.6) <= 0;
  const due = !waiting && (graceOver || everyone);
  useEffect(() => {
    if (!due || done.current) return;
    onTimeUp().then((ok) => { if (ok) done.current = true; });
  });

  return (
    <>
      <TimerBar fraction={left / q.time_limit_seconds} height={r(16)} />
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <Postmark n={game.current_index + 1} of={game.question_count} />
        <div role="timer" aria-label={`${Math.ceil(left)} sekunder kvar`} style={{ textAlign: "right" }}>
          <p className="display num" style={{ fontSize: r(150), lineHeight: 0.8, fontWeight: 800, color: "var(--red)" }}>{Math.ceil(left)}</p>
          <p className="muted" style={{ marginTop: r(10), fontSize: r(22), fontWeight: 500 }}>sekunder kvar</p>
        </div>
      </div>
      <h1 className="display" style={{ margin: "auto 0", maxWidth: r(1220), fontSize: r(questionSize(q.prompt)), lineHeight: 1, fontWeight: 700, textWrap: "balance" }}>
        {q.prompt}
      </h1>
      <div style={{ display: "flex", alignItems: "center", gap: r(40), paddingTop: r(22), borderTop: `${r(4)} solid var(--ink)` }}>
        <p className="caps" style={{ fontSize: r(32), fontWeight: 800, whiteSpace: "nowrap" }}>
          {waiting ? "Spela låten och tryck Starta tiden" : `${answered.size} av ${players.length} har svarat`}
        </p>
        <ul style={{ marginLeft: "auto", display: "flex", gap: r(28), flexWrap: "wrap", justifyContent: "flex-end" }}>
          {players.map((p, n) => {
            const done = answered.has(p.id);
            return (
              <li key={p.id} className="caps" style={{ display: "flex", alignItems: "center", gap: r(12), fontSize: r(32), color: done ? "var(--ink)" : "var(--muted)" }}>
                <Stamp n={n} size={48} rem empty={!done} />
                <span>{p.name}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function Postmark({ n, of }: { n: number; of: number }) {
  return (
    <div className="display" style={{
      width: r(136), height: r(136), flex: "none", borderRadius: "50%", border: `${r(4)} solid var(--ink)`,
      boxShadow: `inset 0 0 0 ${r(6)} var(--paper), inset 0 0 0 ${r(8)} var(--ink)`,
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      textTransform: "uppercase", transform: "rotate(-7deg)",
    }}>
      <span style={{ fontSize: r(18), fontWeight: 700, letterSpacing: "0.14em", lineHeight: 1 }}>Fråga</span>
      <span style={{ fontSize: r(57), fontWeight: 800, lineHeight: 0.95 }}>{n}</span>
      <span style={{ fontSize: r(18), fontWeight: 700, letterSpacing: "0.14em", lineHeight: 1 }}>av {of}</span>
    </div>
  );
}

function facitSize(text: string) {
  if (text.length <= 8) return 190;
  return Math.max(72, Math.round(190 - (text.length - 8) * 8));
}

const CARD_TILTS = [-1.2, 0.8, -0.4, 1.1, -0.9, 0.5, -0.6, 0.9];

function Reveal({ host, q, answers, board, indexOf, onChanged }: {
  host: Host; q: CurrentQuestion; answers: RoundAnswer[]; board: LeaderRow[];
  indexOf: (id: string) => number; onChanged: () => Promise<void>;
}) {
  const byPlayer = new Map(answers.map((a) => [a.player_id, a]));
  const correct = answers.filter((a) => a.is_correct).length;
  const [flipping, setFlipping] = useState<string | null>(null);
  // The last press, so a mistaken one can be undone exactly (KOLLA included).
  const [last, setLast] = useState<{ answerId: string; name: string; correct: boolean; source: string } | null>(null);

  // Keep the cards where they were when the answer was shown, so a press never
  // makes a card jump away from under the host's finger. Newcomers go last.
  const order = useRef<string[]>([]);
  for (const row of board) if (!order.current.includes(row.player_id)) order.current.push(row.player_id);
  const rows = order.current.map((id) => board.find((b) => b.player_id === id)).filter((x): x is LeaderRow => !!x);
  const placeOf = (id: string) => board.findIndex((b) => b.player_id === id) + 1;

  async function flip(a: RoundAnswer, name: string) {
    setFlipping(a.answer_id);
    try {
      await rpc("host_set_grade", { p_game: host.gameId, p_secret: host.secret, p_answer: a.answer_id, p_correct: a.grade_source === "pending" ? true : !a.is_correct });
      setLast({ answerId: a.answer_id, name, correct: !!a.is_correct, source: a.grade_source === "pending" ? "check" : a.grade_source ?? "check" });
      await onChanged();
    } finally {
      setFlipping(null);
    }
  }

  async function undo() {
    if (!last) return;
    setFlipping(last.answerId);
    try {
      await rpc("host_restore_grade", { p_game: host.gameId, p_secret: host.secret, p_answer: last.answerId, p_correct: last.correct, p_source: last.source });
      setLast(null);
      await onChanged();
    } finally {
      setFlipping(null);
    }
  }

  const facit = q.answer ?? "";
  const many = board.length > 6;

  return (
    <div style={{ display: "grid", gridTemplateColumns: `${r(400)} minmax(0, 1fr)`, gap: r(56), flexGrow: 1, minHeight: 0 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: r(18), paddingBottom: r(96) }}>
        <p className="display" style={{ fontSize: r(38), lineHeight: 1.05, fontWeight: 700 }}>{q.prompt}</p>
        <p className="label" style={{ fontSize: r(28), marginTop: r(10) }}>Rätt svar</p>
        <p className="display" style={{ fontSize: r(facitSize(facit)), lineHeight: 0.84, fontWeight: 800, textTransform: "uppercase", color: "var(--green)", overflowWrap: "anywhere" }}>
          {facit}
        </p>
        <p style={{ fontSize: r(26), fontWeight: 600 }}>{correct} av {board.length} hade rätt</p>
        <p className="muted" style={{ fontSize: r(22), lineHeight: 1.35, marginTop: "auto" }}>Blev något fel rättat? Tryck på stämpeln för att ändra.</p>
        {last && (
          <button className="btn btn-secondary" onClick={undo} disabled={flipping !== null}
            style={{ alignSelf: "flex-start", fontSize: r(24), minHeight: r(52), padding: `${r(4)} ${r(20)}`, borderWidth: r(4) }}>
            Ångra ändringen för {last.name}
          </button>
        )}
      </div>
      <ul style={{
        display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: `${r(many ? 14 : 22)} ${r(28)}`,
        alignContent: "start", paddingBottom: r(100), overflow: "hidden",
      }}>
        {rows.map((row, place) => {
          const a = byPlayer.get(row.player_id);
          const n = indexOf(row.player_id);
          const kind = a ? verdictOf(a) : null;
          return (
            <li key={row.player_id} style={{
              background: "var(--card)", boxShadow: "var(--shadow)", height: r(many ? 150 : 196), padding: `${r(16)} ${r(22)}`,
              display: "flex", flexDirection: "column", justifyContent: "space-between",
              transform: `rotate(${CARD_TILTS[place % CARD_TILTS.length]}deg)`,
              transition: "transform 400ms var(--ease)",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: r(14) }}>
                <span className="caps muted num" style={{ fontSize: r(26) }}>{placeOf(row.player_id)}</span>
                <Stamp n={Math.max(0, n)} size={36} rem bg="var(--card)" />
                <span className="caps" style={{ fontSize: r(32), overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name}</span>
                <span className="caps num" style={{ marginLeft: "auto", fontSize: r(32) }}>{row.score}</span>
              </div>
              {a && a.text_answer ? (
                <p className="hand" style={{ fontSize: r(many ? 34 : 42), lineHeight: 1.1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.text_answer}</p>
              ) : (
                <p className="muted" style={{ fontSize: r(30), fontStyle: "italic" }}>Inget svar</p>
              )}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: r(48) }}>
                {a && kind ? (
                  <button
                    onClick={() => flip(a, row.name)} disabled={flipping === a.answer_id}
                    aria-label={`${row.name}s svar är ${kind === "right" ? "rätt" : kind === "pending" ? "inte rättat än" : kind === "check" ? "markerat för kontroll, räknas som fel" : "fel"}. Tryck för att ändra.`}
                    style={{ background: "none", border: 0, padding: 0 }}
                  >
                    <Verdict kind={kind} size={30} rem tilt={place % 2 ? 5 : -6} />
                  </button>
                ) : <span />}
                {a?.is_correct && <span className="caps num" style={{ fontSize: r(32), color: "var(--green)" }}>+{a.points}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}


function Final({ board, indexOf, count }: { board: LeaderRow[]; indexOf: (id: string) => number; count: number }) {
  const winner = board[0];
  if (!winner) return <p style={{ fontSize: r(28) }}>Ingen deltog.</p>;
  const nameSize = winner.name.length > 8 ? Math.max(90, 190 - (winner.name.length - 8) * 12) : 190;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: r(72), flexGrow: 1 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: r(20) }}>
        <Stamp n={Math.max(0, indexOf(winner.player_id))} size={150} rem tilt={-4} className="land" />
        <h1 className="display" style={{ fontSize: r(nameSize), lineHeight: 0.84, fontWeight: 800, textTransform: "uppercase", overflowWrap: "anywhere" }}>
          {winner.name}<br />vinner
        </h1>
        <p className="display num" style={{ fontSize: r(72), lineHeight: 0.9, fontWeight: 800, color: "var(--red)" }}>{winner.score} poäng</p>
      </div>
      <ol style={{ display: "flex", flexDirection: "column", paddingBottom: r(100) }}>
        {board.map((row, i) => (
          <li key={row.player_id} style={{ height: r(board.length > 7 ? 62 : 80), display: "flex", alignItems: "center", gap: r(16), borderBottom: `${r(2)} solid var(--track)` }}>
            <span className="caps num" style={{ fontSize: r(32), width: r(34) }}>{i + 1}</span>
            <Stamp n={Math.max(0, indexOf(row.player_id))} size={36} rem />
            <span className="caps" style={{ fontSize: r(36) }}>{row.name}</span>
            <span aria-hidden="true" style={{ flexGrow: 1, borderBottom: `${r(4)} dotted var(--ink)`, transform: `translateY(${r(8)})` }} />
            <span className="muted" style={{ fontSize: r(20) }}>{row.correct_count} av {count} rätt</span>
            <span className="caps num" style={{ fontSize: r(36), color: i === 0 ? "var(--red)" : "var(--ink)" }}>{row.score}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
