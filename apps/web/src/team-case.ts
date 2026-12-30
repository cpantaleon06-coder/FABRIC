// The team's one case on this site: quote an order. The plan is written here, not made by a model, and
// two agents are asked for the unit price on their own, so they can be seen to agree or not.
import type { Facts, TeamPlan } from "@fabric/exec";

const [SKU, UNITS] = ["FX-209", 12];
const only = (keys: string) => `Reply with only a JSON object with exactly these keys: ${keys}. No other text.`;

export const QUOTE: TeamPlan = {
  id: "quote-fx209", version: 1,
  goal: `Quote ${UNITS} units of ${SKU} and state the return terms.`,
  reviewer: "fabric_desk",
  tasks: [
    { id: "finance", title: "Finance", network: "kestrel_finance", facts: { unit_price_cents: "number", total_cents: "number" }, prompt: `Price ${UNITS} units of part ${SKU}. ${only('"unit_price_cents" (integer), "total_cents" (integer)')}` },
    { id: "legal", title: "Legal", network: "kestrel_legal", facts: { return_days: "number", opened_seal_returnable: "boolean" }, prompt: `Part ${SKU} is a seal. Read the returns policy. ${only('"return_days" (integer, days to return an unused part), "opened_seal_returnable" (boolean)')}` },
    { id: "research", title: "Research", network: "kestrel_research", facts: { unit_price_cents: "number", supplier: "string", stock: "number" }, prompt: `Look up part ${SKU}. ${only('"unit_price_cents" (integer), "supplier" (string), "stock" (integer)')}` },
  ],
  async source(read) {
    const part = await read("lookup_part", { sku: SKU });
    const terms: string = (await read("search_docs", { query: "returns policy" })).documents.find((d: { id: string }) => d.id === "D-102")?.text ?? "";
    return {
      unit_price_cents: part.unit_price_cents, total_cents: part.unit_price_cents * UNITS, supplier: part.supplier, stock: part.stock,
      return_days: Number(/within (\d+) days/.exec(terms)?.[1] ?? undefined), opened_seal_returnable: !/Seals cannot be returned once opened/.test(terms),
    };
  },
};

// The answer to the visitor, put together by code from confirmed facts only.
export const quoteText = (f: Facts) =>
  `${UNITS} x ${SKU} from ${f.supplier}: ${(Number(f.total_cents) / 100).toFixed(2)} euros (${(Number(f.unit_price_cents) / 100).toFixed(2)} each), with ${f.stock} in stock. ` +
  `Unused parts can be returned within ${f.return_days} days; an opened seal ${f.opened_seal_returnable ? "can" : "cannot"} be returned.`;
