import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Clock,
  Cpu,
  FolderKanban,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  api,
  type CommandAuditItem,
  type FileScan,
  type Place,
  type ProcessItem,
  type WorkflowItem,
  type WorkflowRunItem,
} from "./api";
import { errorText, NoticeBar, type Notice, useAsk, usePolling, when } from "./ui";

const READY_COMMANDS: Array<[string, string]> = [
  ["Top memory", "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 Name,Id,CPU"],
  ["Network", "ipconfig"],
  ["Disk space", "Get-Volume | Select-Object DriveLetter,FileSystemLabel,SizeRemaining,Size | Format-Table"],
  ["Windows", "systeminfo | Select-String 'OS Name|OS Version|System Boot Time'"],
];
const ACTIONS: Array<[string, string]> = [
  ["pc_health_audit", "Check PC health"],
  ["workspace_smart_scan", "Tidy a folder"],
  ["safe_powershell", "Run a read-only command"],
  ["social_dispatch_due", "Send posts that are due"],
];
const UNDO_KEY = "skydive.undo";

const saved = (): { id: string; folder: string } | null => {
  try {
    return JSON.parse(localStorage.getItem(UNDO_KEY) || "null");
  } catch {
    return null;
  }
};

export const PCAutomation: React.FC = () => {
  const [dialog, ask] = useAsk();
  const [notice, setNotice] = useState<Notice>(null);
  const fail = (e: unknown, text: string) => setNotice({ text: errorText(e, text), bad: true });

  // ---- commands
  const [command, setCommand] = useState(READY_COMMANDS[0][1]);
  const [risk, setRisk] = useState<{ risk_level: string; risk_reason: string } | null>(null);
  const [audit, setAudit] = useState<CommandAuditItem[]>([]);
  const [running, setRunning] = useState(false);

  const loadAudit = useCallback(async () => setAudit((await api.getCommandAudit()).items), []);
  useEffect(() => {
    void loadAudit().catch(() => undefined);
  }, [loadAudit]);

  useEffect(() => {
    setRisk(null);
    let alive = true;
    const handle = setTimeout(() => {
      if (command.trim())
        void api
          .classifyCommand(command)
          .then((r) => alive && setRisk(r))
          .catch(() => undefined);
    }, 180);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
  }, [command]);

  const runCommand = async () => {
    const level = risk?.risk_level;
    if (level && level !== "safe" && level !== "blocked") {
      const ok = await ask({
        title: "Run this command?",
        body: (
          <>
            <code className="mono">{command}</code>
            <p>{risk?.risk_reason}</p>
          </>
        ),
        action: "Run it",
        danger: true,
      });
      if (!ok) return;
    }
    setRunning(true);
    try {
      // Without `confirmed`, the server itself holds back anything that is not read-only
      const res = await api.runCommand(command, Boolean(level) && level !== "safe");
      if (res.status === "blocked") setNotice({ text: `Not run: ${res.risk_reason}`, bad: true });
      await loadAudit();
    } catch (e) {
      fail(e, "The command failed.");
    } finally {
      setRunning(false);
    }
  };

  const decide = async (id: string, yes: boolean) => {
    try {
      await (yes ? api.approveCommand(id) : api.rejectCommand(id));
      await loadAudit();
    } catch (e) {
      fail(e, "That did not work.");
    }
  };

  // ---- programs
  const [processes, setProcesses] = useState<ProcessItem[] | null>(null);
  const [filter, setFilter] = useState("");
  const [updated, setUpdated] = useState("");
  const loadProcesses = async () => {
    setProcesses((await api.getProcesses()).processes);
    setUpdated(new Date().toLocaleTimeString());
  };
  usePolling(loadProcesses, 6000);

  const stop = async (p: ProcessItem) => {
    const ok = await ask({
      title: `Stop ${p.name}?`,
      body: `Unsaved work in it is lost.${p.detail ? ` It is running ${p.detail}.` : ""} (PID ${p.pid})`,
      action: "Stop program",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.terminateProcess(p.pid, p.name);
      setNotice({ text: `${p.detail || p.name} was stopped.` });
    } catch (e) {
      fail(e, "It could not be stopped.");
    }
    await loadProcesses().catch(() => undefined);
  };
  const needle = filter.trim().toLowerCase();
  const shown = (processes ?? []).filter(
    (p) => !needle || `${p.name} ${p.detail ?? ""} ${p.pid}`.toLowerCase().includes(needle)
  );

  // ---- files
  const [places, setPlaces] = useState<Place[]>([]);
  const [folder, setFolder] = useState("");
  const [scan, setScan] = useState<FileScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [undo, setUndo] = useState(saved);

  const look = async (path: string) => {
    setFolder(path);
    setScanning(true);
    try {
      setScan(await api.scanFiles(path || undefined, true));
    } catch (e) {
      setScan(null);
      fail(e, "That folder could not be read.");
    } finally {
      setScanning(false);
    }
  };
  useEffect(() => {
    void api
      .getPlaces()
      .then((r) => {
        setPlaces(r.places);
        const first = r.places.find((p) => p.name === "Downloads") ?? r.places[0];
        if (first) return look(first.path);
      })
      .catch(() => undefined);
  }, []);

  const keepUndo = (value: { id: string; folder: string } | null) => {
    setUndo(value);
    if (value) localStorage.setItem(UNDO_KEY, JSON.stringify(value));
    else localStorage.removeItem(UNDO_KEY);
  };
  const organize = async () => {
    if (!scan) return;
    const ok = await ask({
      title: `Move ${scan.total_files} files into folders?`,
      body: `They stay inside ${scan.directory}. You can undo it.`,
      action: "Organize",
    });
    if (!ok) return;
    setScanning(true);
    try {
      const res = await api.scanFiles(scan.directory, false);
      if (res.undo_id) keepUndo({ id: res.undo_id, folder: res.directory });
      setNotice({
        text: `Moved ${res.moved} files.${res.errors.length ? ` Left alone: ${res.errors.slice(0, 3).join("; ")}` : ""}`,
        bad: res.errors.length > 0,
      });
      await look(scan.directory);
    } catch (e) {
      fail(e, "The files could not be moved.");
    } finally {
      setScanning(false);
    }
  };
  const undoLast = async () => {
    if (!undo) return;
    try {
      const res = await api.undoFiles(undo.id);
      if (!res.can_retry) keepUndo(null);
      setNotice({
        text: `Put ${res.restored} files back.${res.errors.length ? ` Not moved: ${res.errors.slice(0, 3).join("; ")}` : ""}`,
        bad: res.errors.length > 0,
      });
      await look(undo.folder);
    } catch (e) {
      keepUndo(null);
      fail(e, "Nothing to undo.");
    }
  };

  // ---- automations
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [runs, setRuns] = useState<WorkflowRunItem[]>([]);
  const [name, setName] = useState("");
  const [action, setAction] = useState("pc_health_audit");
  const [minutes, setMinutes] = useState(30);
  const [wfFolder, setWfFolder] = useState("");
  const [wfMove, setWfMove] = useState(false);
  const [wfCommand, setWfCommand] = useState("Get-Date");
  const [busy, setBusy] = useState("");
  const loadWorkflows = async () => {
    const res = await api.getWorkflows();
    setWorkflows(res.workflows);
    setRuns(res.runs);
  };
  usePolling(loadWorkflows, 15000);

  const change = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await work();
      await loadWorkflows();
    } catch (e) {
      fail(e, "That did not work.");
    } finally {
      setBusy("");
    }
  };
  const addWorkflow = async () => {
    const label = ACTIONS.find(([id]) => id === action)?.[1] ?? action;
    const target = wfFolder || places.find((p) => p.name === "Downloads")?.path || "";
    const config: Record<string, unknown> =
      action === "workspace_smart_scan"
        ? { directory: target, dry_run: !wfMove }
        : action === "safe_powershell"
          ? { command: wfCommand.trim() }
          : {};
    const about =
      action === "workspace_smart_scan"
        ? `${wfMove ? "Sorts" : "Looks through"} ${target}.`
        : action === "safe_powershell"
          ? wfCommand.trim()
          : `${label} by itself.`;
    if (action === "workspace_smart_scan" && wfMove) {
      const ok = await ask({
        title: "Let Skydive move files by itself?",
        body: `Every ${minutes} minutes it sorts new loose files in ${target} into folders.`,
        action: "Turn on",
      });
      if (!ok) return;
    }
    await change("add", async () => {
      await api.createWorkflow({
        name: name.trim() || label,
        description: about,
        category: action.startsWith("social") ? "social" : "pc",
        interval_minutes: minutes,
        action_type: action,
        action_config: config,
      });
      setName("");
    });
  };
  const removeWorkflow = async (wf: WorkflowItem) => {
    if (await ask({ title: `Delete “${wf.name}”?`, body: "It stops running.", action: "Delete", danger: true }))
      await change(wf.id, () => api.deleteWorkflow(wf.id));
  };

  const riskClass = risk?.risk_level === "safe" ? "ok" : risk?.risk_level === "moderate" ? "warn" : "danger";

  return (
    <div className="stack">
      {dialog}
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Terminal size={18} color="#38bdf8" /> PowerShell console
            </h3>
            {risk && (
              <span className={`pill ${riskClass}`}>
                {{ safe: "Runs at once", moderate: "Asks first", high: "Asks first", blocked: "Blocked" }[risk.risk_level]}
              </span>
            )}
          </div>
          <div className="row" style={{ marginBottom: 10 }}>
            {READY_COMMANDS.map(([label, cmd]) => (
              <button key={label} className="btn btn-sm" onClick={() => setCommand(cmd)}>
                {label}
              </button>
            ))}
          </div>
          <textarea
            className="textarea mono"
            style={{ minHeight: 74 }}
            aria-label="PowerShell command"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
          />
          <div className="row" style={{ marginTop: 10, justifyContent: "space-between" }}>
            <span className="metric-sub" style={{ flex: 1, minWidth: 180 }}>
              {risk && (
                <>
                  <ShieldAlert size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
                  {risk.risk_reason}
                </>
              )}
            </span>
            <button
              className="btn btn-primary"
              disabled={running || !command.trim() || risk?.risk_level === "blocked"}
              onClick={() => void runCommand()}
            >
              <Play size={15} /> {running ? "Running…" : "Run"}
            </button>
          </div>

          <div className="scroll-list" style={{ marginTop: 14, maxHeight: 330 }}>
            {audit.slice(0, 8).map((item) => (
              <div key={item.id} className="item">
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <code className="mono cmd">{item.command}</code>
                  <div className="row">
                    <span className="metric-sub">{when(item.created_at)}</span>
                    <span
                      className={`pill ${item.status === "executed" ? "ok" : item.status === "pending_approval" ? "warn" : "danger"}`}
                    >
                      {{ executed: "done", pending_approval: "waiting for you" }[item.status] ?? item.status}
                    </span>
                    {item.status === "pending_approval" && (
                      <>
                        <button
                          className="btn btn-sm btn-success"
                          aria-label="Run it"
                          onClick={() => void decide(item.id, true)}
                        >
                          <Check size={12} />
                        </button>
                        <button
                          className="btn btn-sm btn-danger"
                          aria-label="Reject it"
                          onClick={() => void decide(item.id, false)}
                        >
                          <X size={12} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {(item.stdout || item.stderr) && (
                  <div className="terminal-box">{(item.stdout || item.stderr).trim()}</div>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Cpu size={18} color="#fbbf24" /> Running programs
            </h3>
            <span className="metric-sub">{updated ? `Live · ${updated}` : "Reading…"}</span>
          </div>
          <input
            className="input"
            aria-label="Find a program"
            placeholder="Find by name, script or PID"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="table-wrap" style={{ maxHeight: 470, overflowY: "auto", marginTop: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>Program</th>
                  <th>PID</th>
                  <th>CPU</th>
                  <th>RAM</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.pid}>
                    <td>
                      {p.name}
                      {p.detail && <div className="metric-sub">{p.detail}</div>}
                    </td>
                    <td className="mono">{p.pid}</td>
                    <td className={p.cpu_percent >= 4 ? "hot" : ""}>{p.cpu_percent}%</td>
                    <td className={p.ml_profile.includes("heavy") ? "hot" : ""}>{Math.round(p.memory_mb)} MB</td>
                    <td>
                      <button className="btn btn-sm btn-danger" onClick={() => void stop(p)}>
                        Stop
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {processes && shown.length === 0 && <p className="metric-sub">Nothing matches among the busiest programs.</p>}
          </div>
        </section>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Clock size={18} color="#818cf8" /> Automations
            </h3>
            <button className="btn btn-sm" onClick={() => void loadWorkflows().catch((e) => fail(e, "Could not refresh."))}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          <div className="row">
            <select
              className="select"
              style={{ flex: 2, minWidth: 170 }}
              aria-label="What to do"
              value={action}
              onChange={(e) => setAction(e.target.value)}
            >
              {ACTIONS.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <input
              className="input"
              style={{ flex: 2, minWidth: 130 }}
              aria-label="Name"
              placeholder="Name (optional)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label className="row metric-sub" style={{ flexWrap: "nowrap" }}>
              every
              <input
                className="input"
                type="number"
                min={1}
                max={10080}
                style={{ width: 76 }}
                value={minutes}
                onChange={(e) => setMinutes(Math.min(10080, Math.max(1, Number(e.target.value) || 1)))}
              />
              min
            </label>
            <button className="btn btn-primary" disabled={busy === "add"} onClick={() => void addWorkflow()}>
              <Plus size={14} /> Add
            </button>
          </div>
          {action === "workspace_smart_scan" && (
            <div className="row" style={{ marginTop: 10 }}>
              <select
                className="select"
                style={{ width: 190 }}
                aria-label="Folder"
                value={wfFolder || places.find((p) => p.name === "Downloads")?.path || ""}
                onChange={(e) => setWfFolder(e.target.value)}
              >
                {places.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.name}
                  </option>
                ))}
              </select>
              <label className="row metric-sub">
                <input type="checkbox" checked={wfMove} onChange={(e) => setWfMove(e.target.checked)} />
                Move files (off: only report)
              </label>
            </div>
          )}
          {action === "safe_powershell" && (
            <input
              className="input mono"
              style={{ marginTop: 10 }}
              aria-label="Read-only command"
              value={wfCommand}
              onChange={(e) => setWfCommand(e.target.value)}
            />
          )}

          <div className="scroll-list" style={{ marginTop: 12, maxHeight: 360 }}>
            {workflows.map((wf) => (
              <div key={wf.id} className="item">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div style={{ flex: 1, minWidth: 190 }}>
                    <strong>{wf.name}</strong>
                    <div className="metric-sub">{wf.description}</div>
                    <div className="metric-sub">
                      Every {wf.interval_minutes} min · ran {wf.run_count}×
                      {wf.enabled && wf.next_run_at ? ` · next ${when(wf.next_run_at)}` : ""}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      className={`btn btn-sm ${wf.enabled ? "btn-success" : ""}`}
                      title={wf.enabled ? "Click to pause" : "Click to turn on"}
                      disabled={busy === wf.id}
                      onClick={() => void change(wf.id, () => api.toggleWorkflow(wf.id, !wf.enabled))}
                    >
                      {wf.enabled ? "On" : "Paused"}
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={busy === wf.id}
                      onClick={() => void change(wf.id, () => api.runWorkflowNow(wf.id))}
                    >
                      {busy === wf.id ? "Working…" : "Run now"}
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      aria-label={`Delete ${wf.name}`}
                      onClick={() => void removeWorkflow(wf)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {runs.length > 0 && (
            <>
              <div className="label" style={{ marginTop: 14 }}>
                Latest runs
              </div>
              <ul className="runs">
                {runs.slice(0, 6).map((r) => (
                  <li key={r.id}>
                    <span className={`dot ${r.status === "success" ? "ok" : "bad"}`} />
                    <span>
                      <strong>{r.workflow_name}</strong> · {when(r.finished_at)}
                      <div className="metric-sub">{r.summary}</div>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h3 className="card-title">
              <FolderKanban size={18} color="#34d399" /> File organizer
            </h3>
            {undo && (
              <button className="btn btn-sm" onClick={() => void undoLast()}>
                <Undo2 size={13} /> Undo last
              </button>
            )}
          </div>
          <div className="row" style={{ marginBottom: 10 }}>
            {places.map((p) => (
              <button
                key={p.path}
                className={`btn btn-sm ${folder === p.path ? "btn-primary" : ""}`}
                onClick={() => void look(p.path)}
              >
                {p.name}
              </button>
            ))}
          </div>
          <form
            className="row"
            style={{ flexWrap: "nowrap" }}
            onSubmit={(e) => {
              e.preventDefault();
              void look(folder.trim());
            }}
          >
            <input
              className="input"
              aria-label="Folder path"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Or type a folder path"
            />
            <button className="btn" disabled={scanning}>
              {scanning ? "Reading…" : "Look"}
            </button>
            <button
              type="button"
              className="btn btn-success"
              disabled={scanning || !scan?.total_files}
              onClick={() => void organize()}
            >
              Organize
            </button>
          </form>

          {scan && (
            <>
              <p className="metric-sub">
                {scan.total_files
                  ? `${scan.total_files} loose files. Nothing moves until you press Organize.`
                  : "No loose files here: this folder is tidy."}
              </p>
              <div className="row" style={{ marginBottom: 10 }}>
                {Object.entries(scan.category_breakdown).map(([cat, count]) => (
                  <span key={cat} className="pill ok">
                    {cat}: {count}
                  </span>
                ))}
              </div>
              {scan.total_files > 0 && (
                <div className="table-wrap" style={{ maxHeight: 330, overflowY: "auto" }}>
                  <table>
                    <thead>
                      <tr>
                        <th>File</th>
                        <th>Size</th>
                        <th>Goes to</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scan.files.slice(0, 200).map((f) => (
                        <tr key={f.path}>
                          <td style={{ wordBreak: "break-word" }}>{f.name}</td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {f.size_kb >= 1024 ? `${(f.size_kb / 1024).toFixed(1)} MB` : `${Math.ceil(f.size_kb)} KB`}
                          </td>
                          <td className="mono">{f.suggested_folder}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {scan.files.length > 200 && <p className="metric-sub">…and {scan.files.length - 200} more.</p>}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
