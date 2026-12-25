// This page's actions. agent-manifest.json loads this module through "actions.module".
import { LEAD_TIME_ACTION } from "./shop-data.js";

export function registerActions(actions) {
  actions.register(LEAD_TIME_ACTION);
}
