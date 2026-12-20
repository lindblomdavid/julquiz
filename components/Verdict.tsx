import type { RoundAnswer } from "@/lib/supabase";

export type VerdictKind = "right" | "wrong" | "pending" | "check";

export function verdictOf(a: Pick<RoundAnswer, "is_correct" | "grade_source">): VerdictKind {
  if (a.grade_source === "pending" || a.grade_source === null) return "pending";
  if (a.grade_source === "check") return "check";
  return a.is_correct ? "right" : "wrong";
}

const TEXT: Record<VerdictKind, string> = { right: "Rätt", wrong: "Fel", pending: "Rättar", check: "Kolla" };

/** The rubber stamp. Size is the font size in px, or rem when `rem` is set. */
export function Verdict({ kind, size, rem = false, tilt = -6 }: { kind: VerdictKind; size: number; rem?: boolean; tilt?: number }) {
  return (
    <span className={`verdict verdict-${kind}`} style={{
      fontSize: rem ? `${size / 16}rem` : `${size}px`,
      borderWidth: rem ? `${Math.max(4, size / 7) / 16}rem` : `${Math.max(4, size / 11)}px`,
      transform: `rotate(${tilt}deg)`,
    }}>
      {TEXT[kind]}
    </span>
  );
}
