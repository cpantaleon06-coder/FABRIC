// One tool of the page, closed until the visitor opens it. It stays mounted, so its work is kept.
import type { ReactNode } from "react";

export function openTool(id: string) {
  const target = document.getElementById(id);
  const nearest = target?.closest("details");
  for (let d = nearest; d; d = d.parentElement?.closest("details")) d.open = true;
  (nearest ?? target)?.scrollIntoView();
}

// What only an expert needs: closed, and never the only place that says something went wrong.
export const Deep = ({ title = "Technical details", children }: { title?: string; children: ReactNode }) => <details className="deep"><summary>{title}</summary>{children}</details>;

export function Tool({ id, title, about, children, expanded }: { expanded?: boolean;  id: string; title: string; about: string; children: ReactNode }) {
  return (
    <details className="tool" open={expanded}>
      <summary><h2 id={`${id}-heading`}>{title}</h2><span>{about}</span></summary>
      <section id={id} aria-labelledby={`${id}-heading`}>{children}</section>
    </details>
  );
}
