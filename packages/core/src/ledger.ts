// The ledger: every capsule a receiver holds, as family trees, with what each run cost.
// A capsule's `parent` is the digest of the capsule it re-runs or repairs, inside its seal,
// so a family tree is read from the capsules alone. Nothing here calls a model.
import { compareRuns, type Capsule, type Comparison, type Sha256 } from "./index.ts";

export type LedgerNode = {
  capsule: Capsule;
  children: LedgerNode[];
  // How this run differs from its parent; absent on a root.
  link?: Comparison;
  // The capsule names a parent this ledger does not hold (or it closes a loop of changed capsules).
  missingParent?: Sha256;
};

export type LedgerTotals = {
  capsules: number;
  families: number;
  usd: number; // the sum of the costs that are recorded
  priced: number; // capsules with a recorded cost
  unpriced: number; // capsules whose cost is not known
  prompt_tokens: number;
  completion_tokens: number;
};

const byTime = (a: LedgerNode, b: LedgerNode) => a.capsule.created_at.localeCompare(b.capsule.created_at);

export function familyTree(capsules: Capsule[]): LedgerNode[] {
  const nodes = new Map<Sha256, LedgerNode>();
  for (const c of capsules) if (!nodes.has(c.digest)) nodes.set(c.digest, { capsule: c, children: [] });
  const roots: LedgerNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.capsule.parent ? nodes.get(node.capsule.parent) : undefined;
    if (parent && parent !== node) {
      parent.children.push(node);
      node.link = compareRuns(parent.capsule, node.capsule);
    } else {
      if (node.capsule.parent) node.missingParent = node.capsule.parent;
      roots.push(node);
    }
  }
  // Changed capsules can name each other as parents; a loop has no root, so each one becomes a root.
  const seen = new Set<LedgerNode>();
  const walk = (n: LedgerNode) => { if (seen.has(n)) return; seen.add(n); n.children.forEach(walk); };
  roots.forEach(walk);
  for (const node of nodes.values()) {
    if (seen.has(node)) continue;
    for (const n of nodes.values()) n.children = n.children.filter((c) => c !== node);
    delete node.link;
    node.missingParent = node.capsule.parent;
    roots.push(node);
    walk(node);
  }
  const sort = (list: LedgerNode[]) => { list.sort(byTime); list.forEach((n) => sort(n.children)); };
  sort(roots);
  return roots;
}

export function ledgerTotals(capsules: Capsule[]): LedgerTotals {
  const unique = [...new Map(capsules.map((c) => [c.digest, c])).values()];
  const priced = unique.filter((c) => c.cost.usd != null);
  return {
    capsules: unique.length,
    families: familyTree(unique).length,
    usd: priced.reduce((sum, c) => sum + (c.cost.usd as number), 0),
    priced: priced.length,
    unpriced: unique.length - priced.length,
    prompt_tokens: unique.reduce((sum, c) => sum + (c.cost.prompt_tokens ?? 0), 0),
    completion_tokens: unique.reduce((sum, c) => sum + (c.cost.completion_tokens ?? 0), 0),
  };
}
