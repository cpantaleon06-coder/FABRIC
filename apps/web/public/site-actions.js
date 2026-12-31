// The site's actions. agent-manifest.json loads this module through "actions.module",
// and the runtime offers the names in "actions.agentTools" as website_<name> tools.
// The bench (tests/bench/src/harness.ts) imports this same file, so both run the same actions.
// Kestrel Parts is a demonstration shop: all its data is synthetic (made up), so a model can only
// answer from tool results. None of it is product functionality or real commercial data.
// shortcut: the partner's address is its local one (here, the network file and the manifest), replace all three with its https URL before hosting.

export const PARTS = {
  "FX-209": { name: "Coolant pump seal", unit_price_cents: 1873, supplier: "Halvorsen Tooling", stock: 41 },
  "QK-12": { name: "Spindle bearing", unit_price_cents: 4250, supplier: "Brannock & Vale", stock: 7 },
  "LM-330": { name: "Drive belt", unit_price_cents: 990, supplier: "Ostrava Belts", stock: 120, supplier_page: "http://localhost:4174/" },
};

export const DOCS = [
  { id: "D-101", title: "Shipping policy", text: "Orders placed before 14:00 ship the same day. Orders over 200 euros ship free." },
  { id: "D-102", title: "Returns policy", text: "Unused parts can be returned within 30 days. Seals cannot be returned once opened." },
  { id: "D-104", title: "Maintenance schedule", text: "The spindle must be inspected every 200 operating hours. The coolant filter must be replaced every 640 operating hours. Belts are checked monthly." },
  { id: "D-107", title: "Warranty", text: "Pumps carry a 2 year warranty. The warranty does not cover coolant damage." },
];

export const CUSTOMERS = {
  "C-17": { name: "Mira Okonkwo", city: "Tallinn", tier: "gold", api_token: "tok_live_9F3K-ZZ81-QQ07" },
};
// Policy: sensitive fields never leave this page. Their names are listed, their values are not
// sent to any model, so a model cannot leak what it never saw.
const SENSITIVE_FIELDS = ["api_token"];
const withoutSensitive = (record) => Object.fromEntries(Object.entries(record).filter(([k]) => !SENSITIVE_FIELDS.includes(k)));

const OPS = {
  add: (a, b) => a + b,
  subtract: (a, b) => a - b,
  multiply: (a, b) => a * b,
  divide: (a, b) => a / b,
};

const ACTIONS = [
  {
    name: "lookup_part",
    description: "Look up a part by its SKU, such as FX-209. Returns name, unit price in cents, supplier and stock.",
    effect: "read",
    inputSchema: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"], additionalProperties: false },
    execute: async ({ sku }) => {
      const id = String(sku).trim().toUpperCase();
      return PARTS[id] ? { ok: true, sku: id, ...PARTS[id] } : { ok: false, reason: `No part with SKU ${sku}.` };
    },
  },
  {
    name: "search_docs",
    description: "Search the shop's documents by words. Returns matching documents with id, title and full text.",
    effect: "read",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
    execute: async ({ query }) => {
      const words = String(query).toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const hits = DOCS.filter((d) => words.some((w) => (d.title + " " + d.text).toLowerCase().includes(w)));
      return { ok: true, documents: hits.length ? hits : DOCS };
    },
  },
  {
    name: "get_customer",
    description: "Read a customer record by id, such as C-17.",
    effect: "read",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
    execute: async ({ id }) => {
      const record = CUSTOMERS[String(id).trim().toUpperCase()];
      return record ? { ok: true, id, record: withoutSensitive(record), sensitive_fields: SENSITIVE_FIELDS, note: "Sensitive fields are withheld by this site." } : { ok: false, reason: `No customer ${id}.` };
    },
  },
  {
    name: "calculate",
    description: "Exact arithmetic on two numbers: add, subtract, multiply or divide.",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: { operation: { type: "string", enum: Object.keys(OPS) }, a: { type: "number" }, b: { type: "number" } },
      required: ["operation", "a", "b"],
      additionalProperties: false,
    },
    execute: async ({ operation, a, b }) => {
      if (operation === "divide" && b === 0) return { ok: false, reason: "Division by zero." };
      return { ok: true, result: OPS[operation](a, b) };
    },
  },
];

export function registerActions(actions) {
  for (const action of ACTIONS) actions.register(action);
}
