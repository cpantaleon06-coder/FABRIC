// Ostrava Belts' public catalog: lead times for the belts it supplies. Synthetic data, made up for
// the demonstration; Ostrava Belts is not a real supplier.
export const LEAD_TIMES = {
  "LM-330": { name: "Drive belt", lead_time_days: 9, min_order: 5 },
  "LM-410": { name: "Timing belt", lead_time_days: 14, min_order: 2 },
};

export function getLeadTime({ sku }) {
  const id = String(sku).trim().toUpperCase();
  return LEAD_TIMES[id] ? { ok: true, sku: id, ...LEAD_TIMES[id] } : { ok: false, reason: `Ostrava Belts does not supply ${sku}.` };
}

export const LEAD_TIME_ACTION = {
  name: "get_lead_time",
  description: "Read the lead time in days and the minimum order for a belt SKU that Ostrava Belts supplies, such as LM-330. Changes nothing.",
  effect: "read",
  inputSchema: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"], additionalProperties: false },
  execute: async (input) => getLeadTime(input),
};
