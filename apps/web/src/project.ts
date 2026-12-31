import type { Project } from "./store.ts";

export function restoreProject(p: Partial<Project>): Project {
  const strings = (a: unknown): a is string[] => Array.isArray(a) && a.every(v => typeof v === "string");
  if (typeof p?.goal !== "string" || !strings(p.roles) || !strings(p.answers) ||
      !p.roles.length || p.roles.length !== p.answers.length ||
      (p.required !== undefined && typeof p.required !== "string") ||
      (p.notes !== undefined && typeof p.notes !== "string") ||
      (p.answers.at(-1)?.trim() && p.answers.slice(0,-1).some(a => !a.trim())))
    throw new Error("Invalid task structure");
  return { id: crypto.randomUUID(), goal: p.goal, roles: p.roles, answers: p.answers,
    notes: p.notes ?? "", required: p.required ?? "", sources: p.answers.map(a => a ? "Imported" : "") };
}

export function evaluateText(p: Project) {
  const draft = p.answers.at(-1) ?? "";
  return [...new Set((p.required ?? "").split("\n").map(s => s.trim()).filter(Boolean))]
    .map(term => ({term, found: draft.includes(term)}));
}

export function revised(p: Project): Project {
  return {...p, id: crypto.randomUUID(), answers:p.roles.map(()=>""), sources:p.roles.map(()=>"")};
}
