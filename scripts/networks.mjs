// fabric_bench is the one network written by hand. fabric_desk is the same assistant without the
// partner call, so it is made from it.
//
//   node scripts/networks.mjs     write apps/web/public/fabric_desk.network.json
//
// bench/test/sites.test.ts fails when the published file is not the one this makes.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withoutTools } from "../packages/core/src/index.ts";

const file = (name) => fileURLToPath(new URL(`../apps/web/public/${name}.network.json`, import.meta.url));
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
export const deskText = () => JSON.stringify(deskFrom(JSON.parse(readFileSync(file("fabric_bench"), "utf8"))), null, 2) + "\n";

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeFileSync(file("fabric_desk"), deskText());
