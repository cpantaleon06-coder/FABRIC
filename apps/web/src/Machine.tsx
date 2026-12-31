// The two drawings that every explanation on the page shares: an agent, and the machine that
// checks its answer. They only show the state they are given; the fixed rules decide it.
import type { ReactNode } from "react";

export type Look = "idle" | "busy" | "pass" | "fail" | "cannot";
export const lookOf = (verdict: string): Look => (verdict === "PASS" ? "pass" : verdict === "FAIL" ? "fail" : "cannot");
// A verdict in the words of the page.
export const WORD: Record<string, string> = { PASS: "Correct", FAIL: "Wrong", "CANNOT CHECK": "Could not check" };
export const DISPLAY: Record<"pass" | "fail" | "cannot", string> = { pass: "It passes the rule", fail: "It does not pass the rule", cannot: "Nothing to check" };

const MARKS: Partial<Record<Look, string>> = { pass: "M14 25l8 8 15-17", fail: "M16 16l18 18M34 16L16 34", cannot: "M18 19q0-7 7-7t7 7q0 5-7 8v3M25 37v.5" };

export function Robot({ mood, color }: { mood: "ready" | "busy" | "off"; color: "blue" | "coral" }) {
  return (
    <svg className={`robot ${color} ${mood}`} viewBox="0 0 200 232" aria-hidden="true">
      <g className="limbs"><path d="M100 40V18" /><path d="M46 150q-24 8-22 40M154 150q24 8 22 40" strokeWidth="13" /><path d="M78 206v18M122 206v18" strokeWidth="16" /></g>
      <circle className="light" cx="100" cy="13" r="9" />
      <rect className="shell" x="50" y="132" width="100" height="78" rx="16" />
      <rect className="shell" x="30" y="38" width="140" height="92" rx="24" />
      <rect className="visor" x="46" y="56" width="108" height="56" rx="14" />
      <g className="eyes">{mood === "off" ? <path d="M70 84h16M114 84h16" /> : <path d="M78 76v16M122 76v16" />}</g>
      <path className="vents" d="M80 164h40M80 178h40" />
    </svg>
  );
}

// step: how many of a run's three steps are done or under way, while it runs.
export function Machine({ id, look, said, expects, display, step = 0, children }: { id?: string; look: Look; said: string; expects: string; display: string; step?: number; children?: ReactNode }) {
  return (
    <div className={`machine ${look}`} id={id}>
      <div className="lamp" aria-hidden="true"><svg viewBox="0 0 50 50">{MARKS[look] && <path d={MARKS[look]} />}</svg></div>
      <div className="case">
        <div className="slots">
          <div className="slot in"><span>The answer</span><p key={said}>{said}</p></div>
          <div className="slot"><span>The rule wants</span><p>{expects}</p></div>
        </div>
        <p className="display">{display}{look === "busy" && <span className="steps" aria-hidden="true">{[1, 2, 3].map((n) => <i key={n} className={n <= step ? "on" : ""} />)}</span>}</p>
      </div>
      {children && <div className="paper">{children}</div>}
    </div>
  );
}
