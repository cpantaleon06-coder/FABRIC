// Per-run authorization of a partner request, not a grant to any downstream tool.
export const lookupText = "What is the lead time for LM-330?";
export type Mode = "ask" | "once" | "deny";

export function partnerPermission(mode: Mode, site: string, ask: (text: string) => boolean, now = Date.now) {
  const local = ["localhost", "127.0.0.1", "web.fabric.test"].includes(new URL(site).hostname);
  const partner = new URL("https://ostrava-belts.pages.dev/ostrava_belts");
  if (local) {
    partner.protocol = "http:";
    partner.host = "localhost:4174";
  }
  const target = partner.href;
  const host = new URL(target).host;
  const expires = now() + 60_000;
  let revoked = false, requested = false, resolved = false, invoked = false;
  let approved: string | undefined;
  const active = () => !revoked && now() < expires;
  return {
    target,
    revoke() { revoked = true; },
    async decide({origin, text, kind}: {origin: string; text: string; kind?: string}): Promise<"allow" | "decline"> {
      if (!active() || requested || mode === "deny" || origin !== host || kind !== "network" || !text) return "decline";
      requested = true;
      const ok = mode === "once" ? text === lookupText : ask(`Allow one request to ${target}?\n${text}`);
      if (!ok || !active()) return "decline";
      approved = text;
      return "allow";
    },
    register(engine: any) {
      const resolve = engine.resolveRemote.bind(engine);
      engine.resolveRemote = async (ref: string, ...args: unknown[]) => {
        if (!active() || !approved || resolved || ref !== target) throw new Error("Partner outside this grant");
        resolved = true;
        const session = await resolve(ref, ...args);
        return {
          async invoke(req: any, ...rest: unknown[]) {
            if (!active() || invoked || req?.user_message?.text !== approved || Object.keys(req.sly_data ?? {}).length)
              throw new Error("Partner request outside this grant");
            invoked = true;
            return session.invoke(req, ...rest);
          },
        };
      };
    },
  };
}
