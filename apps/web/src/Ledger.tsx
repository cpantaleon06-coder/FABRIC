import { familyTree, ledgerTotals, type Capsule, type LedgerNode } from "@fabric/core";
import { Activity } from "./Activity.tsx";
import { token } from "./Board.tsx";
import { askOf } from "./Quick.tsx";
import { lookOf, WORD } from "./Machine.tsx";
import { Deep, Tool } from "./Tool.tsx";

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

// The same tree in plain words.
function Plain({ node }: { node: LedgerNode }) {
  const c = node.capsule;
  const l = node.link;
  return (
    <li>
      <div className="ledger-node">
        <span className={`verdict ${lookOf(c.result.verdict)}`}>{WORD[c.result.verdict]}</span>{" "}
        <strong>{(c.check.kind === "exam" && askOf(c.check.exam_id)) || c.claim}</strong>
        <p className="note">{l ? "Run again" : "First file"} · {new Date(c.created_at).toLocaleDateString()}{l && ` · ${l.agree == null ? "cannot be compared" : l.agree ? "same result" : "different result"}`}</p>
      </div>
      {node.children.length > 0 && <ul>{node.children.map((n) => <Plain key={n.capsule.digest} node={n} />)}</ul>}
    </li>
  );
}

export function Ledger({ capsules, saved }: { capsules: Capsule[]; saved: number }) {
  const t = ledgerTotals(capsules);
  const tokens = t.prompt_tokens + t.completion_tokens;
  return (
    <Tool id="ledger" title={token ? "Your files" : "History"} about={token ? "Each file and the runs that came from it." : "Your files, what was done, who decided and what it cost."}>
      {t.capsules === 0 ? (
        <p className="note">No files yet. Open one in Check a file, and it appears here.</p>
      ) : (
        <>
          <p>Each new run is under the file it came from.</p>
          <ul className="ledger-tree">{familyTree(capsules).map((n) => <Plain key={n.capsule.digest} node={n} />)}</ul>
          <Deep>
          <p id="ledger-summary" role="status">
            {t.capsules} capsule{t.capsules === 1 ? "" : "s"} in {t.families} famil{t.families === 1 ? "y" : "ies"}.{" "}
            {t.priced ? `Recorded cost ${usd(t.usd)} for ${t.priced}.` : "No cost recorded."}
            {t.unpriced > 0 && ` ${t.unpriced} without a recorded cost, so the total is not known.`}
            {tokens > 0 && ` ${tokens.toLocaleString()} tokens (${t.prompt_tokens.toLocaleString()} in, ${t.completion_tokens.toLocaleString()} out).`}
          </p>
          <ul className="ledger-tree">{familyTree(capsules).map((n) => <Node key={n.capsule.digest} node={n} />)}</ul>
          </Deep>
        </>
      )}
      {!token && <Activity saved={saved} />}
    </Tool>
  );
}
