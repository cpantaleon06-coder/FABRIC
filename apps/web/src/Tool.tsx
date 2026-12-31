// One tool of the page, closed until the visitor opens it. It stays mounted, so its work is kept.
import type { ReactNode } from "react";

export function openTool(id: string) {
  const target = document.getElementById(id);
  const tool = target?.closest("details");
  if (tool) tool.open = true;
  (tool ?? target)?.scrollIntoView();
}

export function Tool({ id, title, about, children }: { id: string; title: string; about: string; children: ReactNode }) {
  return (
    <details className="tool">
      <summary><h2 id={`${id}-heading`}>{title}</h2><span>{about}</span></summary>
      <section id={id} aria-labelledby={`${id}-heading`}>{children}</section>
    </details>
  );
}
