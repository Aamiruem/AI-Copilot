// The fast link between Autopilot and the Jiwa desktop app: a named pipe that takes a command in milliseconds and
// reports how it really ended. Autopilot starts Jiwa with "electron -r jiwa_link.js <jiwa folder>", so Jiwa's own files
// are never changed and downloading Jiwa again cannot remove this. It gives Jiwa a command exactly as if it was typed
// in its bar, so Jiwa's own checks and questions apply. Only this Windows user can open the pipe's name and nothing is
// open to the network.
// One JSON line in, one out: ping | plan | do | status | open | listen | settings | bar | stop | quit.
const { app, BrowserWindow, ipcMain } = require("electron");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const user = os.userInfo().username.replace(/[^\p{L}\p{N}_.-]/gu, "_");
const NAME = "\\\\.\\pipe\\jiwa-commands-" + user;
const jiwa = (file) => require(path.join(app.getAppPath(), "app", file));

let bar; // the web page of Jiwa's bar: commands come from it, and Jiwa reports to it
let home; // the page of Jiwa's own window, which has the switch for the floating bar
let task = null;
let count = 0;
let busy = false;
let review = false;

// ------------------------------------------------------------------ what Jiwa can do with no AI
const KINDS = new Set([
  "local", "new_tab", "minimize_all", "browser_control", "scroll", "calculation", "previous_app", "swap", "undo",
  "workspace", "repeat_layout", "target",
]);
const known = (t) =>
  t.kind === "plan" ? t.steps.length > 0 && t.steps.every(known) : KINDS.has(t.kind) && !t.goal;
function label(t, text) {
  try {
    return String(jiwa("task-plan.js").heading(t) || text);
  } catch {
    return text;
  }
}
/** The steps of a request when Jiwa understands every one of them, or null. `parts`: how often Jiwa reports "done". */
function plan(text, depth = 0) {
  const { planRequest } = jiwa("task-plan.js");
  const { local, declinedAction, correctedLaunch } = jiwa("commands.js");
  const { desktopRequest } = jiwa("desktop-voice.js");
  const { isWorkflow } = jiwa("workflows.js");
  const words = jiwa("jiwa-commands.js");
  if (!text || depth > 6 || isWorkflow(text) || declinedAction(text)) return null;
  const whole = planRequest(text) || desktopRequest(text);
  if (whole) {
    if (!known(whole)) return null;
    const list = whole.kind === "plan" ? whole.steps : [whole];
    return { steps: list.map((t) => label(t, text)), parts: 1 };
  }
  const input = correctedLaunch(text, "auto") || text;
  const [head, rest] = words.splitCommand(input);
  if (rest) {
    const first = plan(head, depth + 1);
    const after = first && plan(rest, depth + 1);
    return after ? { steps: [...first.steps, ...after.steps], parts: first.parts + after.parts } : null;
  }
  const step = local(words.translateCommand(input), "auto") || local(input, "auto");
  return step ? { steps: [label({ kind: "local", step }, input)], parts: 1 } : null;
}

// ------------------------------------------------------------------ how the command given here ended
function ended(state, text) {
  if (!task || (task.state !== "running" && task.state !== "stopped")) return;
  Object.assign(task, { state, text: String(text || ""), ms: Date.now() - task.at });
}
function heard(name, data) {
  if (name === "busy") busy = Boolean(data);
  if (name === "review") review = Boolean(data);
  if (name === "draft") ended("failed", "Jiwa needs an AI connection for that.");
  if (name === "reset") {
    busy = review = false;
    if (task?.state === "running") ended("stopped", "");
  }
  if (name !== "end" || !data) return;
  review = false;
  if (data.kind === "done") {
    if (task) task.left -= 1;
    if (!task || task.left <= 0) ended("done", data.text);
  } else if (data.kind === "reply") ended("answered", data.text);
  else if (data.kind === "paused") ended("stopped", data.text);
  else ended("failed", data.text || data.notice?.text || data.notice?.title);
}
app.on("web-contents-created", (_event, page) => {
  page.on("did-finish-load", () => {
    if (/\/app\/jiwa\.html/.test(page.getURL())) {
      home = page;
      page.once("destroyed", () => (home = undefined));
    }
    if (bar === page || !/\/app\/bar\.html/.test(page.getURL())) return;
    bar = page;
    const send = page.send.bind(page);
    page.send = (channel, ...args) => {
      if (channel === "ui") {
        try {
          heard(...args);
        } catch {
          // reporting must never stop Jiwa itself
        }
      }
      return send(channel, ...args);
    };
    page.once("destroyed", () => (bar = undefined));
    setTimeout(flags, 1200, process.argv); // what this start was asked to do, once Jiwa has settled
  });
});

const asBar = (channel, ...args) => ipcMain.emit(channel, { sender: bar, senderFrame: bar.mainFrame }, ...args);
const again = (...argv) => app.emit("second-instance", {}, argv, "", { waylandOnly: false });
const OPS = {
  ping: () => ({ ok: true }),
  status: () => ({ ok: true, busy, review, bar: Boolean(BrowserWindow.fromWebContents(bar)?.isVisible()), task: task && { ...task, at: undefined, left: undefined } }),
  plan: (text) => {
    const p = plan(text);
    return { ok: true, instant: Boolean(p), steps: p?.steps || [] };
  },
  do: (text) => {
    const p = plan(text);
    task = { id: ++count, state: "running", text: "", ms: null, instant: Boolean(p), at: Date.now(), left: p?.parts || 1 };
    asBar("command", text);
    return { ok: true, id: task.id };
  },
  open: () => (again(), { ok: true }),
  settings: () => (again("--settings"), { ok: true }),
  // the same request the "Floating bar" button in Jiwa's window makes
  bar: () => {
    if (!home || home.isDestroyed()) return { ok: false, error: "starting" };
    home.executeJavaScript('void pilot.send("bar")').catch(() => {});
    return { ok: true };
  },
  stop: () => (asBar("stop"), { ok: true }),
  listen: () => (again(), bar.send("ui", "listen"), { ok: true }),
  quit: () => (setTimeout(() => app.quit(), 50), { ok: true }),
};
/** The start flags Autopilot uses when Jiwa is closed: --jiwa-do=<base64url text>, --jiwa-listen, --jiwa-quit. */
function flags(argv) {
  if (!bar || bar.isDestroyed()) return;
  const given = argv.find((a) => a.startsWith("--jiwa-do="));
  if (given) OPS.do(Buffer.from(given.slice(10), "base64url").toString("utf8").trim().slice(0, 2000));
  else if (argv.includes("--jiwa-listen")) OPS.listen();
  else if (argv.includes("--jiwa-quit")) OPS.quit();
}
app.on("second-instance", (_event, argv) => flags(argv));
function answer(line) {
  try {
    const { op, text = "" } = JSON.parse(line);
    if (!bar || bar.isDestroyed()) return { ok: false, error: "starting" };
    if (!Object.hasOwn(OPS, op)) return { ok: false, error: "unknown" };
    return OPS[op](String(text).trim().slice(0, 2000));
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}
const server = net.createServer((socket) => {
  let got = "";
  socket.setEncoding("utf8");
  socket.on("error", () => {});
  socket.on("data", (part) => {
    got += part;
    if (got.length > 20000) return socket.destroy();
    const at = got.indexOf("\n");
    if (at < 0) return;
    const line = got.slice(0, at);
    got = "";
    socket.end(JSON.stringify(answer(line)) + "\n");
  });
});
server.on("error", () => {}); // a second Jiwa: the first one keeps the pipe and this one only passes its message on
app.whenReady().then(() => server.listen(NAME));
