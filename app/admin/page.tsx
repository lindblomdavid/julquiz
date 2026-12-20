"use client";

import { useCallback, useEffect, useState } from "react";
import { rpc, rpcOne, type Game, type Question } from "@/lib/supabase";

const ADMIN = "julquiz-admin";
const TIMES = [20, 30, 45];

interface Draft { id: string | null; kind: "text" | "song"; prompt: string; answer: string; accepted: string; time: number }

const empty: Draft = { id: null, kind: "text", prompt: "", answer: "", accepted: "", time: 30 };

const toDraft = (q: Question): Draft => ({
  id: q.id, kind: q.kind, prompt: q.prompt, answer: q.answer,
  accepted: q.accepted_answers.join("\n"), time: q.time_limit_seconds,
});

export default function AdminPage() {
  const [password, setPassword] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { setPassword(localStorage.getItem(ADMIN)); setReady(true); }, []);
  if (!ready) return <main className="admin" />;
  if (!password) return <Login onLogin={(pw) => { localStorage.setItem(ADMIN, pw); setPassword(pw); }} />;
  return <Editor password={password} onLogout={() => { localStorage.removeItem(ADMIN); setPassword(null); }} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="admin" style={{ maxWidth: 1280, margin: "0 auto", padding: "40px 32px 80px" }}>{children}</main>;
}

function Login({ onLogin }: { onLogin: (pw: string) => void }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Shell>
      <h1 className="display" style={{ fontSize: 72, fontWeight: 800, textTransform: "uppercase", lineHeight: 0.9, paddingBottom: 12, borderBottom: "6px solid var(--ink)" }}>Frågor</h1>
      <form style={{ marginTop: 32, maxWidth: 420, display: "flex", flexDirection: "column", gap: 10 }}
        onSubmit={async (e) => {
          e.preventDefault();
          try { await rpc("admin_login", { p_password: pw }); onLogin(pw); } catch (err) { setError((err as Error).message); }
        }}>
        <label htmlFor="kod" className="label" style={{ fontSize: 20 }}>Quizledarens kod</label>
        <input id="kod" type="password" value={pw} onChange={(e) => { setPw(e.target.value); setError(null); }} autoFocus
          style={{ border: "2px solid var(--ink)", borderRadius: 4, padding: "10px 12px", fontSize: 18, background: "var(--card)" }} />
        {error && <p className="field-error">{error}</p>}
        <div><button className="btn" type="submit">Logga in</button></div>
      </form>
    </Shell>
  );
}

function Editor({ password, onLogout }: { password: string; onLogout: () => void }) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  // Answers stay hidden unless asked for, so a glance at the screen gives nothing away.
  const [showAll, setShowAll] = useState(false);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const isShown = (id: string | null) => showAll || (id !== null && shown.has(id));
  const toggleRow = (id: string) => setShown((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const load = useCallback(async () => {
    try {
      setQuestions((await rpc<Question[]>("admin_list_questions", { p_password: password })) ?? []);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes("lösenord")) onLogout(); else setError(msg);
    }
  }, [password, onLogout]);

  useEffect(() => { load(); }, [load]);

  // A quiz that is still open (lobby or mid-game) can be ended from here too.
  const [active, setActive] = useState<Game | null>(null);
  const loadActive = useCallback(async () => {
    try { setActive(await rpcOne<Game>("get_active_game")); } catch { /* not important here */ }
  }, []);
  useEffect(() => { loadActive(); }, [loadActive]);

  async function endQuiz() {
    if (!window.confirm("Är du säker på att du vill avsluta quizet som pågår?\n\nDet går inte att ångra. Spelarna ser slutställningen med poängen hittills.")) return;
    try {
      await rpc("admin_finish_games", { p_password: password });
      await loadActive();
    } catch (err) { setError((err as Error).message); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    if (!draft.prompt.trim() || !draft.answer.trim()) { setError("Fyll i både frågan och rätt svar."); return; }
    setBusy(true); setError(null); setSaved(false);
    try {
      const q = await rpcOne<Question>("admin_save_question", {
        p_password: password, p_id: draft.id, p_position: null, p_kind: draft.kind, p_prompt: draft.prompt,
        p_answer: draft.answer, p_accepted: draft.accepted.split(/\n|;/).map((s) => s.trim()).filter(Boolean),
        p_time_limit: draft.time,
      });
      await load();
      if (q) setDraft(toDraft(q));
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= questions.length) return;
    const ids = questions.map((q) => q.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try {
      await rpc("admin_reorder_questions", { p_password: password, p_ids: ids });
      await load();
    } catch (err) { setError((err as Error).message); }
  }

  async function remove(q: Question) {
    if (!window.confirm("Ta bort frågan?")) return;
    try {
      await rpc("admin_delete_question", { p_password: password, p_id: q.id });
      if (draft?.id === q.id) setDraft(null);
      await load();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <Shell>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 24, paddingBottom: 12, borderBottom: "6px solid var(--ink)", flexWrap: "wrap" }}>
        <h1 className="display" style={{ fontSize: 72, fontWeight: 800, textTransform: "uppercase", lineHeight: 0.9 }}>Frågor</h1>
        <p className="muted" style={{ fontSize: 18, marginBottom: 6 }}>{questions.length} frågor. Ändringar gäller nästa gång du öppnar lobbyn.</p>
        <div style={{ marginLeft: "auto", display: "flex", gap: 12 }}>
          <button className="btn btn-secondary" onClick={() => { setShowAll(!showAll); setShown(new Set()); }} aria-pressed={showAll}>
            <Eye open={!showAll} /> {showAll ? "Dölj svaren" : "Visa svaren"}
          </button>
          <a className="btn btn-secondary" href="/screen" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", minHeight: 52, fontSize: 22, padding: "6px 24px" }}>Till storskärmen</a>
          <button className="btn" onClick={() => { setDraft({ ...empty }); setSaved(false); setError(null); }}>Ny fråga</button>
        </div>
      </div>

      {active?.id && (
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", marginTop: 20, padding: "12px 16px", border: "3px solid var(--ink)" }}>
          <p style={{ fontSize: 20, margin: 0 }}>
            Ett quiz pågår just nu ({active.status === "lobby" ? "i lobbyn" : `fråga ${active.current_index + 1} av ${active.question_count}`}).
          </p>
          <button className="btn btn-secondary" onClick={endQuiz} style={{ marginLeft: "auto" }}>Avsluta quiz</button>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 440px), 1fr))", gap: 40, marginTop: 28, alignItems: "start" }}>
        <ol>
          {questions.map((q, i) => (
            <li key={q.id} style={{ display: "flex", gap: 14, alignItems: "flex-start", padding: "14px 10px", borderBottom: "2px solid var(--track)", background: draft?.id === q.id ? "var(--tint)" : undefined }}>
              <span className="caps num muted" style={{ fontSize: 24, width: 32, flex: "none" }}>{i + 1}</span>
              <button onClick={() => { setDraft(toDraft(q)); setSaved(false); setError(null); }}
                style={{ background: "none", border: 0, padding: 0, textAlign: "left", flexGrow: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 18, fontWeight: 600, lineHeight: 1.3 }}>
                  {q.kind === "song" && <span className="label" style={{ fontSize: 14, marginRight: 8, color: "var(--blue)" }}>Låt</span>}{q.prompt}
                </span>
                <span style={{ display: "block", marginTop: 4, fontSize: 16 }}>
                  <span className="muted">Rätt svar: </span>
                  {isShown(q.id)
                    ? <span className="hand" style={{ fontSize: 20 }}>{q.answer}</span>
                    : <span className="muted" aria-label="dolt">• • • • •</span>}
                </span>
              </button>
              <div style={{ display: "flex", gap: 6, flex: "none" }}>
                <button className="icon-btn" aria-label={`${isShown(q.id) ? "Dölj" : "Visa"} svaret på fråga ${i + 1}`}
                  aria-pressed={isShown(q.id)} onClick={() => toggleRow(q.id)} disabled={showAll}>
                  <Eye open={!isShown(q.id)} />
                </button>
                <button className="icon-btn" aria-label={`Flytta upp fråga ${i + 1}`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button className="icon-btn" aria-label={`Flytta ner fråga ${i + 1}`} disabled={i === questions.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button className="icon-btn" aria-label={`Ta bort fråga ${i + 1}`} onClick={() => remove(q)}>✕</button>
              </div>
            </li>
          ))}
        </ol>

        <div style={{ position: "sticky", top: 24 }}>
          {draft ? (
            <form onSubmit={save} style={{ background: "var(--card)", boxShadow: "var(--shadow)", padding: 28, display: "flex", flexDirection: "column", gap: 18 }}>
              <h2 className="caps" style={{ fontSize: 34 }}>{draft.id ? "Ändra fråga" : "Ny fråga"}</h2>
              <Field label="Fråga" id="f-prompt">
                <textarea id="f-prompt" rows={3} value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
              </Field>
              <Field label="Rätt svar (facit)" id="f-answer">
                <div style={{ display: "flex", gap: 8 }}>
                  <input id="f-answer" type={isShown(draft.id) || !draft.id ? "text" : "password"} autoComplete="off"
                    value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} />
                  {draft.id && (
                    <button type="button" className="icon-btn" style={{ width: 48, height: 48, flex: "none" }}
                      aria-label={isShown(draft.id) ? "Dölj svaret" : "Visa svaret"} aria-pressed={isShown(draft.id)}
                      onClick={() => toggleRow(draft.id!)} disabled={showAll}>
                      <Eye open={!isShown(draft.id)} />
                    </button>
                  )}
                </div>
              </Field>
              <Field label="Godkänn också (valfritt)" id="f-acc" hint="Ett svar per rad. Claude godkänner dessutom stavfel och andra formuleringar.">
                <textarea id="f-acc" rows={3} value={draft.accepted} onChange={(e) => setDraft({ ...draft, accepted: e.target.value })}
                  style={isShown(draft.id) || !draft.id ? undefined : { filter: "blur(6px)" }}
                  onFocus={() => { if (draft.id && !isShown(draft.id)) toggleRow(draft.id); }} />
              </Field>
              <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }}>
                <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend className="label" style={{ fontSize: 18, marginBottom: 8 }}>Tid att svara</legend>
                  <div style={{ display: "flex", gap: 8 }}>
                    {TIMES.map((t) => (
                      <label key={t} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 18, minHeight: 44, padding: "0 12px", border: "2px solid var(--ink)", borderRadius: 4, background: draft.time === t ? "var(--ink)" : "transparent", color: draft.time === t ? "var(--paper)" : "var(--ink)", cursor: "pointer" }}>
                        <input type="radio" name="time" className="sr-only" checked={draft.time === t} onChange={() => setDraft({ ...draft, time: t })} />
                        {t} s
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 18, marginTop: 28 }}>
                  <input type="checkbox" checked={draft.kind === "song"} onChange={(e) => setDraft({ ...draft, kind: e.target.checked ? "song" : "text" })} style={{ width: 22, height: 22 }} />
                  Låtfråga (du spelar låten)
                </label>
              </div>
              {error && <p className="field-error">{error}</p>}
              {saved && !error && <p style={{ color: "var(--green)", fontWeight: 600 }}>Sparad.</p>}
              <div style={{ display: "flex", gap: 12 }}>
                <button className="btn" type="submit" disabled={busy}>Spara</button>
                <button className="btn btn-secondary" type="button" onClick={() => setDraft(null)}>Stäng</button>
              </div>
            </form>
          ) : (
            <p className="muted" style={{ fontSize: 18 }}>Välj en fråga i listan eller tryck på Ny fråga.</p>
          )}
          {!draft && error && <p className="field-error" style={{ marginTop: 12 }}>{error}</p>}
        </div>
      </div>
    </Shell>
  );
}

function Field({ label, id, hint, children }: { label: string; id: string; hint?: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <label htmlFor={id} className="label" style={{ fontSize: 18 }}>{label}</label>
      {children}
      {hint && <p className="muted" style={{ fontSize: 15 }}>{hint}</p>}
    </div>
  );
}

function Eye({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={{ verticalAlign: "-3px" }}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {!open && <path d="M3 3l18 18" />}
    </svg>
  );
}
