// fabric_bench is the one network written by hand. fabric_desk is the same assistant without the
// partner call, so it is made from it. The team's three specialists are made from fabric_desk: each
// has one agent and only the site actions its task needs.
//
//   node scripts/site/networks.mjs     write fabric_desk and the specialists in apps/web/public/
//
// tests/bench/test/sites.test.ts fails when the published file is not the one this makes.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withoutTools } from "../../packages/core/src/index.ts";

const file = (name) => fileURLToPath(new URL(`../../apps/web/public/${name}.network.json`, import.meta.url));
const PARTNER_RULES = "\nHow to work with the supplier:"; // the lead's instructions from here on are about the partner

export function deskFrom(bench) {
  const { link_labels, ...desk } = withoutTools(bench, Object.keys(bench.link_labels));
  const lead = desk.tools[0];
  const cut = lead.instructions.indexOf(PARTNER_RULES);
  if (cut < 0) throw new Error(`${lead.name} has no "${PARTNER_RULES.trim()}" part to leave out`);
  lead.instructions = lead.instructions.slice(0, cut);
  lead.function.description = lead.function.description.replace("Kestrel Parts: part", "Kestrel Parts from the shop's own data: part");
  desk.metadata.description = "The Kestrel Parts assistant without the partner supplier call, so runtimes that do not contact other origins can run it.";
  return desk;
}

export const SPECIALISTS = {
  kestrel_finance: { role: "finance", does: "Prices parts and computes totals", tools: ["website_lookup_part", "website_calculate"], rule: "Use website_calculate for every calculation. Do not compute numbers yourself." },
  kestrel_legal: { role: "legal", does: "Reads the shop's terms: returns, warranty and shipping", tools: ["website_search_docs"], rule: "Answer only from the text of a document." },
  kestrel_research: { role: "research", does: "Finds a part's supplier, stock and price", tools: ["website_lookup_part", "website_search_docs"], rule: "Copy values exactly as the tool gives them." },
};

export function specialistFrom(desk, name) {
  const { role, does, tools, rule } = SPECIALISTS[name];
  const [lead] = desk.tools;
  const agent = {
    ...lead, name: `${role}_agent`, tools,
    function: { ...lead.function, description: `${does}, from the shop's own data.` },
    instructions: `You are the ${role} agent of a team at Kestrel Parts.\nFacts come only from website_* tool results. Never guess.\n${rule}\nWhen the user asks for an exact format, answer in that format only.`,
  };
  return { ...desk, metadata: { description: `The ${role} agent of the Kestrel Parts team. ${does}.` }, tools: [agent, ...desk.tools.filter((t) => tools.includes(t.name))] };
}

// The text of every network this makes, by name.
export function madeNetworks() {
  const desk = deskFrom(JSON.parse(readFileSync(file("fabric_bench"), "utf8")));
  const made = { fabric_desk: desk, ...Object.fromEntries(Object.keys(SPECIALISTS).map((name) => [name, specialistFrom(desk, name)])) };
  return Object.fromEntries(Object.entries(made).map(([name, network]) => [name, JSON.stringify(network, null, 2) + "\n"]));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) for (const [name, text] of Object.entries(madeNetworks())) writeFileSync(file(name), text);
