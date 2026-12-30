// Skydive has no sign-in of its own. When it is shown inside Autopilot, real posting and AI answers go through that
// signed-in page: this file sends it a message and waits for the reply. Autopilot itself asks before anything is public.
const PARENTS = ["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:5183", "http://localhost:5183"];

export interface AutopilotChannel {
  id: string;
  name: string;
  max_chars: number;
  needs_media: boolean;
  publish: boolean;
  connected: boolean;
  account: string;
  problem: string;
}

export interface AutopilotPost {
  id: string;
  platform: string;
  platform_name: string;
  title: string;
  caption: string;
  hashtags: string[];
  status: string;
  status_label: string;
  scheduled_at: string | null;
  published_at: string | null;
  post_url: string;
  error: string;
  can_publish: boolean;
  account: string;
}

export interface AutopilotSocial {
  paused: boolean;
  channels: AutopilotChannel[];
  posts: AutopilotPost[];
}

type Waiting = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number };

const parentOrigin = (): string | null => {
  if (window.parent === window) return null;
  let origin = window.location.ancestorOrigins?.[0] ?? "";
  if (!origin && document.referrer) origin = new URL(document.referrer).origin;
  return PARENTS.includes(origin) ? origin : null;
};

const ORIGIN = parentOrigin();

/** Autopilot's SkyDive page shows one section at a time (?embed=pc) and has the menu, the title and the voice itself. */
export const EMBED = new URLSearchParams(window.location.search).get("embed");

/** Tells the SkyDive page something about this one: its height, or the section it wants to go to. */
export function tellPage(message: { height: number } | { tab: string }): void {
  if (ORIGIN) window.parent.postMessage({ skydive: 1, ...message }, ORIGIN);
}

/** Runs fn when the SkyDive page asks for a section. */
export function onSection(fn: (tab: string) => void): () => void {
  const listen = (e: MessageEvent) => {
    if (e.source === window.parent && e.origin === ORIGIN && e.data?.skydive === 1 && typeof e.data.show === "string")
      fn(e.data.show);
  };
  window.addEventListener("message", listen);
  return () => window.removeEventListener("message", listen);
}
const waiting = new Map<number, Waiting>();
let nextId = 1;

if (ORIGIN) {
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== window.parent || e.origin !== ORIGIN || e.data?.skydive !== 1) return;
    const w = waiting.get(e.data.id);
    if (!w) return;
    waiting.delete(e.data.id);
    clearTimeout(w.timer);
    if (e.data.ok) w.resolve(e.data.result);
    else w.reject(new Error(e.data.error || "Autopilot could not do that."));
  });
}

function call<T>(name: string, args: Record<string, unknown> = {}, seconds = 160): Promise<T> {
  if (!ORIGIN) return Promise.reject(new Error("Open Skydive inside Autopilot for this."));
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    const timer = window.setTimeout(() => {
      waiting.delete(id);
      reject(new Error("Autopilot did not answer. Refresh the page."));
    }, seconds * 1000);
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    window.parent.postMessage({ skydive: 1, id, call: name, args }, ORIGIN);
  });
}

const DECISION = 900; // these wait for the person's answer in Autopilot's dialog

let linked: Promise<boolean> | null = null;

export const autopilot = {
  /** True when this page is inside a signed-in Autopilot page that knows these requests. */
  linked: () => (linked ??= ORIGIN ? call("hello", {}, 5).then(() => true, () => false) : Promise.resolve(false)),
  social: () => call<AutopilotSocial>("social", {}, 60),
  write: (args: { topic: string; platform: string; tone: string }) =>
    call<{ title: string; caption: string; hashtags: string[]; ai: boolean; problems: string[] }>("write", args),
  send: (args: { platform: string; title: string; caption: string; when: string }) =>
    call<{ cancelled?: boolean; post?: AutopilotPost }>("send", args, DECISION),
  post: (id: string, action: "approve" | "publish" | "delete") =>
    call<{ cancelled?: boolean; deleted?: boolean; post?: AutopilotPost }>("post", { id, action }, DECISION),
  ask: (text: string, history: Array<{ role: string; content: string }>) =>
    call<{ reply: string; status: string }>("ask", { text, history }),
  open: (view: string) => call<{ ok: boolean }>("open", { view }, 10),
};
