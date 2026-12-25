// The reads Ostrava Belts shares with agent sites that call its network. Each runs in a
// hidden frame on this origin, with this site's code (runtime/action-bridge.js).
import { LEAD_TIME_ACTION } from "../shop-data.js";

// Lead times are on the public page, so every site may read them.
export function registerActions(actions) {
  actions.register({ ...LEAD_TIME_ACTION, availability: "bridge", callerOrigins: ["*"] });
}
