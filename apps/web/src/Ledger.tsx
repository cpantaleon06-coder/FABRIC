import { familyTree, ledgerTotals, type Capsule, type LedgerNode } from "@fabric/core";
import { Tool } from "./Tool.tsx";

const short = (digest: string) => digest.replace("sha256:", "").slice(0, 12);
const usd = (n: number) => `$${n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;

// What changed from the parent run, read from the two capsules.
function linkText(node: LedgerNode, parent: Capsule): string {
  const l = node.link!;
  const parts = [l.sameModel ? "same model" : `model ${parent.setup.model} → ${node.capsule.setup.model}`];
  if (l.sameNetwork === false) parts.push("network changed");
  parts.push(l.agree == null ? "results cannot be compared" : l.agree ? "agrees with its parent" : "differs from its parent");
  return parts.join(" · ");
}

function Node({ node, parent }: { node: LedgerNode; parent?: Capsule }) {
  const c = node.capsule;
  const v = c.result.verdict;
  return (
    <li>
      <div className="ledger-node">
        <span className={`verdict ${v === "PASS" ? "pass" : v === "FAIL" ? "fail" : "cannot"}`}>{v}</span>{" "}
        <strong>{c.check.kind === "exam" ? `Exam ${c.check.exam_id}` : "Command check"}</strong> on {c.setup.model}
        {" · "}{c.author?.agent ?? "unnamed agent"} · {new Date(c.created_at).toLocaleString()} · capsule <code>{short(c.digest)}</code>
        {" · "}{c.cost.usd == null ? "cost not recorded" : usd(c.cost.usd)}
        {parent && <p className="note">{linkText(node, parent)}</p>}
        {node.missingParent && <p className="note">Its parent, capsule <code>{short(node.missingParent)}</code>, is not in this workspace.</p>}
      </div>
      {node.children.length > 0 && <ul>{node.children.map((n) => <Node key={n.capsule.digest} node={n} parent={c} />)}</ul>}
    </li>
  );
}

export function Ledger({ capsules }: { capsules: Capsule[] }) {
  const t = ledgerTotals(capsules);
  const tokens = t.prompt_tokens + t.completion_tokens;
  return (
    <Tool id="ledger" title="History" about="Where each checked file came from, and what it cost.">
      <p>
        Every capsule in this workspace, as family trees. A re-run is a child of the capsule it re-runs, and a repair is a child of
        the run it repairs. The link is part of each capsule's seal, so the tree is read from the capsules alone.
      </p>
      {t.capsules === 0 ? (
        <p className="note">No capsules yet. Import one in Check a file; your runs and repairs of it appear here too.</p>
      ) : (
        <>
          <p id="ledger-summary" role="status">
            {t.capsules} capsule{t.capsules === 1 ? "" : "s"} in {t.families} famil{t.families === 1 ? "y" : "ies"}.{" "}
            {t.priced ? `Recorded cost ${usd(t.usd)} for ${t.priced}.` : "No cost recorded."}
            {t.unpriced > 0 && ` ${t.unpriced} without a recorded cost, so the total is not known.`}
            {tokens > 0 && ` ${tokens.toLocaleString()} tokens (${t.prompt_tokens.toLocaleString()} in, ${t.completion_tokens.toLocaleString()} out).`}
          </p>
          <ul className="ledger-tree">{familyTree(capsules).map((n) => <Node key={n.capsule.digest} node={n} />)}</ul>
        </>
      )}
    </Tool>
  );
}
