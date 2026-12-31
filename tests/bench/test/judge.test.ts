import { describe, expect, it } from "vitest";
import { browserRows, exitCode } from "../../../scripts/check/judge-check.mjs";

const PASSED = "PASS  the inspector shows version\nPASS  fixed code verifies the answer\nPASS  the receipt holds no key\nPASS  discovery reads this site's passport\n";

describe("judge:check report", () => {
  it("sorts the browser checks into report lines", () => {
    const rows = browserRows("exec.e2e.mjs", 0, `${PASSED}\nAll 4 checks pass.\n`);
    expect(Object.values(rows).map((r: any) => r.status)).toEqual(["PASS", "PASS", "PASS", "PASS"]);
    const failed = browserRows("exec.e2e.mjs", 1, `${PASSED}FAIL  an edited receipt is caught\n\n1 check(s) failed.\n`);
    expect(failed["Receipt checks"]).toEqual({ status: "FAIL", detail: "an edited receipt is caught" });
    expect(failed.Discovery.status).toBe("PASS");
  });

  it("never passes a script that stopped early, did not start or exited with an error", () => {
    const early = browserRows("exec.e2e.mjs", 1, "PASS  the inspector shows version\nERROR Timeout\n\n1 check(s) failed.\n");
    expect(early["Browser execution"].status).toBe("FAIL");
    expect(early["Receipt checks"].status).toBe("NOT TESTED");
    expect(browserRows("link.e2e.mjs", 1, "Error: browser did not launch")["Partner interaction"].status).toBe("FAIL");
    expect(browserRows("link.e2e.mjs", 1, "PASS  a\n\nAll 1 checks pass.\n")["Partner interaction"].status).toBe("FAIL");
  });

  it("returns success only when every line passed", () => {
    const all = Object.fromEntries(["Environment", "Unit tests", "Type checking", "Build", "Official conformance", "Simulated machines", "Public files", "Runtime files", "CORS", "Discovery",
      "Browser execution", "Verification", "Receipt checks", "Partner interaction", "Partner permission", "Capsules", "Agent team", "Drafts with three agents", "Shared task board", "Saved executions", "Storage migration", "Workspace isolation", "No key in logs", "Cleanup"].map((l) => [l, { status: "PASS" }]));
    expect(exitCode(all)).toBe(0);
    expect(exitCode({ ...all, Discovery: { status: "NOT TESTED" } })).toBe(1);
    expect(exitCode({ ...all, CORS: undefined })).toBe(1);
  });
});
