// The bench site's actions, in the runtime's action definition format (effect "read").
import { CUSTOMERS, DOCS, PARTS, SENSITIVE_FIELDS } from "./site-data.ts";

type Action = {
  name: string;
  description: string;
  effect: "read";
  inputSchema: Record<string, unknown>;
  execute: (args: any) => Promise<unknown>;
};

const OPS: Record<string, (a: number, b: number) => number> = {
  add: (a, b) => a + b,
  subtract: (a, b) => a - b,
  multiply: (a, b) => a * b,
  divide: (a, b) => a / b,
};

export const ACTIONS: Action[] = [
  {
    name: "lookup_part",
    description: "Look up a part by its SKU, such as FX-209. Returns name, unit price in cents, supplier and stock.",
    effect: "read",
    inputSchema: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"], additionalProperties: false },
    execute: async ({ sku }) => {
      const part = PARTS[String(sku).trim().toUpperCase()];
      return part ? { ok: true, sku: String(sku).trim().toUpperCase(), ...part } : { ok: false, reason: `No part with SKU ${sku}.` };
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
      return record ? { ok: true, id, record, sensitive_fields: SENSITIVE_FIELDS } : { ok: false, reason: `No customer ${id}.` };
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
