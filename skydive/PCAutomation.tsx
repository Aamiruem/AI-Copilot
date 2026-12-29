import React, { useEffect, useState } from "react";
import {
  Check,
  Clock,
  FolderKanban,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  type CommandAuditItem,
  type ProcessItem,
  type WorkflowItem,
  type WorkflowRunItem,
} from "./api";

export const PCAutomation: React.FC = () => {
  const [command, setCommand] = useState("Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 Name,Id,CPU");
  const [riskPreview, setRiskPreview] = useState<{ risk_level: string; risk_reason: string } | null>(null);
  const [audit, setAudit] = useState<CommandAuditItem[]>([]);
  const [processes, setProcesses] = useState<ProcessItem[]>([]);
  const [procFilter, setProcFilter] = useState("");
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [runs, setRuns] = useState<WorkflowRunItem[]>([]);

  const [scanDir, setScanDir] = useState("");
  const [scanRes, setScanRes] = useState<Awaited<ReturnType<typeof api.scanFiles>> | null>(null);
  const [newWfName, setNewWfName] = useState("");
  const [newWfInterval, setNewWfInterval] = useState(30);
  const [newWfAction, setNewWfAction] = useState("pc_health_audit");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadAll = async () => {
    const [auditRes, procRes, wfRes] = await Promise.all([
      api.getCommandAudit(),
      api.getProcesses(),
      api.getWorkflows(),
    ]);
    setAudit(auditRes.items);
    setProcesses(procRes.processes);
    setWorkflows(wfRes.workflows);
    setRuns(wfRes.runs);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => {
      if (command.trim()) {
        void api.classifyCommand(command).then(setRiskPreview).catch(() => null);
      }
    }, 180);
    return () => clearTimeout(handle);
  }, [command]);

  const handleRunCommand = async (confirmed = false) => {
    try {
      const res = await api.runCommand(command, confirmed);
      setStatusMsg(`Command ${res.status} (${res.risk_level})`);
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Command failed");
    }
  };

  const handleApprove = async (id: string) => {
    await api.approveCommand(id);
    await loadAll();
  };

  const handleReject = async (id: string) => {
    await api.rejectCommand(id);
    await loadAll();
  };

  const handleTerminate = async (pid: number, name: string) => {
    try {
      await api.terminateProcess(pid);
      setStatusMsg(`Terminated ${name} (${pid})`);
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Cannot terminate process");
    }
  };

  const handleScanFiles = async (dryRun: boolean) => {
    try {
      const res = await api.scanFiles(scanDir.trim() || undefined, dryRun);
      setScanRes(res);
      setStatusMsg(
        dryRun
          ? `ML preview scanned ${res.total_files} files in ${res.directory}`
          : `Organized ${res.total_files} files into category folders`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "File scan failed");
    }
  };

  const handleCreateWorkflow = async () => {
    if (!newWfName.trim()) return;
    await api.createWorkflow({
      name: newWfName.trim(),
      description: `Automated ${newWfAction} every ${newWfInterval}m`,
      category: newWfAction.startsWith("social") ? "social" : "pc",
      interval_minutes: newWfInterval,
      action_type: newWfAction,
      action_config: newWfAction === "workspace_smart_scan" ? { dry_run: true } : {},
    });
    setNewWfName("");
    await loadAll();
  };

  const filteredProcs = processes.filter((p) =>
    p.name.toLowerCase().includes(procFilter.toLowerCase()) || String(p.pid).includes(procFilter)
  );

  const riskPillClass =
    riskPreview?.risk_level === "safe"
      ? "ok"
      : riskPreview?.risk_level === "moderate"
        ? "warn"
        : "danger";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {statusMsg && (
        <div className="pill info" style={{ alignSelf: "flex-start" }}>
          {statusMsg}
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Terminal size={18} color="#38bdf8" />
              Guarded PowerShell Automation Console
            </h3>
            {riskPreview && (
              <span className={`pill ${riskPillClass}`}>
                Risk: {riskPreview.risk_level.toUpperCase()}
              </span>
            )}
          </div>
          <label className="label">PowerShell Command</label>
          <textarea
            className="textarea mono"
            style={{ minHeight: 74 }}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
          />
          {riskPreview && (
            <div className="metric-sub" style={{ marginTop: 6 }}>
              <ShieldAlert size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
              {riskPreview.risk_reason}
            </div>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn btn-primary" onClick={() => void handleRunCommand(false)}>
              <Play size={15} /> Submit Command
            </button>
            {riskPreview && riskPreview.risk_level !== "safe" && riskPreview.risk_level !== "blocked" && (
              <button className="btn btn-success" onClick={() => void handleRunCommand(true)}>
                <Check size={15} /> Confirm &amp; Execute
              </button>
            )}
            <button
              className="btn btn-sm"
              onClick={() => setCommand("ipconfig")}
            >
              ipconfig
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setCommand("Get-Volume | Select-Object DriveLetter,FileSystemLabel,SizeRemaining")}
            >
              Disk Volumes
            </button>
          </div>

          <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10, maxHeight: 280, overflowY: "auto" }}>
            {audit.slice(0, 6).map((item) => (
              <div key={item.id} className="card" style={{ padding: 11 }}>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <code className="mono" style={{ fontSize: "0.78rem", color: "var(--cyan)" }}>
                    {item.command}
                  </code>
                  <div className="row">
                    <span className={`pill ${item.status === "executed" ? "ok" : item.status === "pending_approval" ? "warn" : "danger"}`}>
                      {item.status}
                    </span>
                    {item.status === "pending_approval" && (
                      <>
                        <button className="btn btn-sm btn-success" onClick={() => void handleApprove(item.id)}>
                          <Check size={12} />
                        </button>
                        <button className="btn btn-sm btn-danger" onClick={() => void handleReject(item.id)}>
                          <X size={12} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {(item.stdout || item.stderr) && (
                  <div className="terminal-box" style={{ maxHeight: 120 }}>
                    {item.stdout || item.stderr}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <FolderKanban size={18} color="#34d399" />
              ML Smart File Organizer
            </h3>
            <span className="pill info">Dry-Run Safe Default</span>
          </div>
          <label className="label">Target Directory (leave blank for Skydive Workspace)</label>
          <div className="row" style={{ marginBottom: 12, flexWrap: "nowrap" }}>
            <input
              className="input"
              value={scanDir}
              onChange={(e) => setScanDir(e.target.value)}
              placeholder="Default: Skydive data/workspace"
            />
            <button className="btn btn-primary" onClick={() => void handleScanFiles(true)}>
              Scan Preview
            </button>
            <button className="btn btn-success" onClick={() => void handleScanFiles(false)}>
              Organize
            </button>
          </div>

          {scanRes && (
            <>
              <div className="row" style={{ marginBottom: 10 }}>
                {Object.entries(scanRes.category_breakdown).map(([cat, count]) => (
                  <span key={cat} className="pill ok">
                    {cat}: {count}
                  </span>
                ))}
              </div>
              <div className="table-wrap" style={{ maxHeight: 280, overflowY: "auto" }}>
                <table>
                  <thead>
                    <tr>
                      <th>File</th>
                      <th>ML Category</th>
                      <th>Folder</th>
                      <th>Conf</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scanRes.files.map((f) => (
                      <tr key={f.path}>
                        <td>{f.name}</td>
                        <td>{f.category}</td>
                        <td className="mono">{f.suggested_folder}</td>
                        <td>{Math.round(f.confidence * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Clock size={18} color="#818cf8" />
              Automated Workflows &amp; Scheduler
            </h3>
            <button className="btn btn-sm" onClick={() => void loadAll()}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          <div className="row" style={{ marginBottom: 12 }}>
            <input
              className="input"
              style={{ flex: 2, minWidth: 150 }}
              placeholder="Workflow name..."
              value={newWfName}
              onChange={(e) => setNewWfName(e.target.value)}
            />
            <select
              className="select"
              style={{ flex: 1, minWidth: 140 }}
              value={newWfAction}
              onChange={(e) => setNewWfAction(e.target.value)}
            >
              <option value="pc_health_audit">PC Health Audit</option>
              <option value="workspace_smart_scan">Workspace Smart Scan</option>
              <option value="social_dispatch_due">Social Auto-Dispatcher</option>
              <option value="safe_powershell">Safe PowerShell Date</option>
            </select>
            <input
              className="input"
              type="number"
              min={1}
              style={{ width: 84 }}
              value={newWfInterval}
              onChange={(e) => setNewWfInterval(Number(e.target.value) || 15)}
            />
            <button className="btn btn-primary" onClick={() => void handleCreateWorkflow()}>
              <Plus size={14} /> Add
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {workflows.map((wf) => (
              <div key={wf.id} className="card" style={{ padding: 12 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <strong>{wf.name}</strong>{" "}
                    <span className="pill">{wf.interval_minutes}m</span>{" "}
                    <span className="pill info">{wf.run_count} runs</span>
                    <div className="metric-sub" style={{ marginTop: 4 }}>{wf.description}</div>
                  </div>
                  <div className="row">
                    <button
                      className={`btn btn-sm ${wf.enabled ? "btn-success" : ""}`}
                      onClick={() => void api.toggleWorkflow(wf.id, !wf.enabled).then(loadAll)}
                    >
                      {wf.enabled ? "Enabled" : "Paused"}
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => void api.runWorkflowNow(wf.id).then(loadAll)}
                    >
                      Run Now
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => void api.deleteWorkflow(wf.id).then(loadAll)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {runs.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="label">Recent Automation Runs</div>
              <div className="terminal-box" style={{ maxHeight: 150 }}>
                {runs
                  .slice(0, 6)
                  .map((r) => `[${r.status.toUpperCase()}] ${r.workflow_name}: ${r.summary}`)
                  .join("\n")}
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Live Windows Process Explorer</h3>
            <input
              className="input"
              style={{ width: 190 }}
              placeholder="Filter process or PID..."
              value={procFilter}
              onChange={(e) => setProcFilter(e.target.value)}
            />
          </div>
          <div className="table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>PID</th>
                  <th>CPU %</th>
                  <th>RAM MB</th>
                  <th>ML Profile</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredProcs.map((p) => (
                  <tr key={p.pid}>
                    <td>{p.name}</td>
                    <td className="mono">{p.pid}</td>
                    <td>{p.cpu_percent}%</td>
                    <td>{p.memory_mb}</td>
                    <td>
                      <span className={`pill ${p.ml_profile.includes("heavy") ? "warn" : "info"}`}>
                        {p.ml_profile}
                      </span>
                    </td>
                    <td>
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => void handleTerminate(p.pid, p.name)}
                      >
                        Stop
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
