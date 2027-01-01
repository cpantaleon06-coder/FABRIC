// The start page and the notebook speak the visitor's language: Spanish, or English for everybody else.
export const es = typeof navigator !== "undefined" && typeof location !== "undefined" && (new URLSearchParams(location.search).get("lang") ?? navigator.language).startsWith("es");
export const t = (english: string, spanish: string) => (es ? spanish : english);
