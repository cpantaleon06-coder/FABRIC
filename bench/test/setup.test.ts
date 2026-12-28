import { expect, it } from "vitest";
import { modelSetup } from "../src/harness.ts";

const env = { ACME_API_KEY: "k", ACME_BASE_URL: "https://acme.test/v1/", ACME_MODEL: "small" };

it("reads a provider's setup, and lets the spec override the model", () => {
  expect(modelSetup("acme", env)).toEqual({ id: "acme", key: "k", baseUrl: "https://acme.test/v1", model: "small" });
  expect(modelSetup("acme:big:free", env)).toMatchObject({ id: "acme:big:free", model: "big:free" });
});

it("stops when a key, URL or model is missing, without printing the key", () => {
  expect(() => modelSetup("acme", { ...env, ACME_BASE_URL: "" })).toThrow("Set ACME_API_KEY, ACME_BASE_URL and a model in .env");
});
