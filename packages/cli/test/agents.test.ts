import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askAgent, findAgents } from "../src/agents.ts";
import { chooseFolder, listShared, look, openShared, readText, recent, remember, saveShared } from "../src/folder.ts";

const home = mkdtempSync(path.join(tmpdir(), "fabric-home-")), project = path.join(home, "work"), seen = path.join(home, "seen.json");
const before = { ...process.env };
const live = new AbortController().signal;

// Stand-ins for the real programs: they say what they were given, and never reach a model.
const program = (name: string, body: string) => {
  const file = path.join(home, "bin", name);
  writeFileSync(file, `#!${process.execPath}\nconst fs = require("fs"); const args = process.argv.slice(2); const text = fs.readFileSync(0, "utf8");\nfs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, text, files: fs.readdirSync("."), env: Object.keys(process.env) }));\n${body}\n`);
  chmodSync(file, 0o755);
};
beforeAll(() => {
  for (const d of ["bin", "work/plans", "work/.secret", ".ssh"]) mkdirSync(path.join(home, d), { recursive: true });
  Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), PATH: path.join(home, "bin") + ":" + process.env.PATH, CLAUDECODE: "1", FABRIC_MODEL_KEY: "private" });
  program("claude", 'if (text === "wait") setInterval(() => {}, 1000); else console.log(JSON.stringify(text === "fail" ? { is_error: true, result: "Not logged in. Please run /login" } : { result: "claude: " + text }));');
  program("codex", 'fs.writeFileSync(args[args.indexOf("-o") + 1], "codex: " + text);');
});
afterAll(() => { process.env = before; });

describe("agents of this computer", () => {
  it("finds them, and gives each one only the text", async () => {
    expect((await findAgents()).slice(0, 2)).toEqual([{ id: "claude-code", name: "Claude Code" }, { id: "codex", name: "Codex" }]);
    for (const [id, name] of [["claude-code", "claude"], ["codex", "codex"]]) {
      expect(await askAgent(id, "Plan; $(rm -rf x)", live)).toBe(`${name}: Plan; $(rm -rf x)`);
      const got = JSON.parse(readFileSync(seen, "utf8"));
      expect(got.files).toEqual([]);
      expect(got.args.join(" ")).not.toContain("Plan");
      expect(got.env).not.toContain("CLAUDECODE");
      expect(got.env).not.toContain("FABRIC_MODEL_KEY");
      expect(got.args.join("|")).toContain(name === "claude" ? "--tools||" : "-s|read-only");
    }
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith("fabric-agent-"))).toEqual([]);
  });
  it("says why one did not answer, and stops it when the person leaves", async () => {
    await expect(askAgent("claude-code", "fail", live)).rejects.toThrow("Not logged in");
    await expect(askAgent("../sh", "x", live)).rejects.toThrow("not on this computer");
    const leave = new AbortController(), waiting = askAgent("claude-code", "wait", leave.signal);
    setTimeout(() => leave.abort(), 300);
    await expect(waiting).rejects.toThrow("Stopped");
  });
});

describe("folders and shared notebooks", () => {
  it("shows text files of the home folder, and nothing hidden or outside", () => {
    writeFileSync(path.join(project, "notes.md"), "The bus costs 300 euros.");
    writeFileSync(path.join(project, "photo.png"), "x"); writeFileSync(path.join(project, ".env"), "KEY=1"); writeFileSync(path.join(home, ".ssh/id.txt"), "key");
    expect(look(project, project)).toMatchObject({ folders: ["plans"], files: ["notes.md"], up: home });
    expect(look(home, project).up).toBe(null);
    expect(readText(path.join(project, "notes.md"), project)).toEqual({ name: "notes.md", text: "The bus costs 300 euros." });
    symlinkSync(path.join(home, ".ssh/id.txt"), path.join(project, "link.txt")); symlinkSync("/etc", path.join(project, "etc"));
    for (const bad of [".ssh/id.txt", "work/link.txt", "work/.env", "work/photo.png", "work/../.ssh/id.txt"]) expect(() => readText(home + "/" + bad, project)).toThrow();
    for (const bad of ["/", "/etc", home + "/work/etc", home + "/work/.secret", "work", 7]) expect(() => look(bad, project)).toThrow();
    expect(() => chooseFolder(path.join(project, "notes.md"), project)).toThrow("Choose a folder");
  });
  it("remembers the last folders once each, and forgets those that are gone", () => {
    for (const f of [home, project, home, path.join(home, "gone")]) remember(f);
    expect(recent()).toEqual([home, project]);
  });
  it("never saves over a change that the person has not seen", () => {
    const notebook = { id: "0b0e7d6c-1111-4222-8333-444455556666", goal: "Plan" };
    const first: any = saveShared(project, { notebook, by: "Ana", rev: null });
    const second: any = saveShared(project, { notebook: { ...notebook, goal: "Plan B" }, by: "Luis", rev: first.rev });
    expect(saveShared(project, { notebook: { ...notebook, goal: "Mine" }, by: "Ana", rev: first.rev })).toMatchObject({ theirs: { by: "Luis", rev: second.rev, notebook: { goal: "Plan B" } } });
    expect(listShared(project)).toMatchObject([{ id: notebook.id, goal: "Plan B", by: "Luis", rev: second.rev }]);
    expect(openShared(project, notebook.id).notebook.goal).toBe("Plan B");
    expect(() => saveShared(project, { notebook, by: " ", rev: null })).toThrow("name");
    for (const id of ["../../x", "", 3]) { expect(() => saveShared(project, { notebook: { ...notebook, id }, by: "Ana" })).toThrow(); expect(() => openShared(project, id)).toThrow(); }
    writeFileSync(path.join(project, ".fabric/notebooks", notebook.id + ".json"), "{half");
    expect(listShared(project)).toEqual([]);
    expect(existsSync(path.join(home, "x.json"))).toBe(false);
  });
});
