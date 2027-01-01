// Only `fabric open` gives one, after "#": it lets this page ask the program on this computer.
export const token = typeof location === "undefined" ? null : new URLSearchParams(location.hash.slice(1)).get("board");
