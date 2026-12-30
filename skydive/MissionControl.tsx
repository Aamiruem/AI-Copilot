import React, { useState } from "react";
import {
  Activity,
  AlertTriangle,
  Cpu,
  HardDrive,
  MemoryStick,
  Play,
  Rocket,
  ShieldCheck,
  Wifi,
} from "lucide-react";
import { autopilot, EMBED } from "./bridge";
import { usePolling } from "./ui";
import { TelemetryChart } from "./TelemetryChart";
import { VoiceCopilot } from "./VoiceCopilot";
import {
  api,
  type ProcessItem,
  type SocialPost,
  type TelemetryForecast,
  type TelemetrySnapshot,
  type WorkflowItem,
} from "./api";

interface Props {
  snapshot: TelemetrySnapshot | null;
  history: TelemetrySnapshot[];
  forecast: TelemetryForecast | null;
  onNavigate: (tab: string) => void;
}

export const MissionControl: React.FC<Props> = ({ snapshot, history, forecast, onNavigate }) => {
  const [processes, setProcesses] = useState<ProcessItem[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [posts, setPosts] = useState<Pick<SocialPost, "status">[]>([]);
  const [apps, setApps] = useState<string[]>([]);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadSummary = async () => {
    try {
      const [procRes, wfRes, postRes, appRes] = await Promise.all([
        api.getProcesses(),
        api.getWorkflows(),
        api.getSocialPosts(),
        api.getApps(),
      ]);
      setProcesses(procRes.processes.slice(0, 6));
      setWorkflows(wfRes.workflows);
      setApps(appRes.apps);
      const real = (await autopilot.linked()) ? await autopilot.social().then((s) => s.posts, () => []) : [];
      setPosts([...real, ...postRes.posts]);
    } catch {
      // handled gracefully via empty state
    }
  };

  usePolling(loadSummary, 10000);

  const handleLaunch = async (app: string) => {
    try {
      const res = await api.launchApp(app);
      setActionMsg(`Launched ${res.app} (PID ${res.pid})`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : "Launch failed");
    }
  };

  const pendingPosts = posts.filter((p) => p.status === "pending_approval").length;
  const scheduledPosts = posts.filter((p) => p.status === "scheduled").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {snapshot?.is_anomaly && (
        <div
          className="card"
          style={{
            borderColor: "rgba(251, 113, 133, 0.5)",
            background: "rgba(244, 63, 94, 0.1)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div className="row">
            <AlertTriangle color="#fb7185" size={20} />
            <div>
              <strong>This PC needs attention:</strong> {snapshot.anomaly_reasons.join(" · ")}
            </div>
          </div>
          <button className="btn btn-sm btn-danger" onClick={() => onNavigate("pc")}>
            See what uses it
          </button>
        </div>
      )}

      <div className="grid-4">
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="metric-sub">CPU Load ({snapshot?.cpu_count ?? "-"} cores)</span>
            <Cpu size={18} color="#38bdf8" />
          </div>
          <div className="metric-value">{snapshot ? `${snapshot.cpu_percent}%` : "--"}</div>
          <div className="metric-sub">
            Trend: <strong>{forecast?.cpu_trend ?? "measuring"}</strong>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${snapshot?.cpu_percent ?? 0}%` }} />
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="metric-sub">Memory</span>
            <MemoryStick size={18} color="#818cf8" />
          </div>
          <div className="metric-value">{snapshot ? `${snapshot.memory_percent}%` : "--"}</div>
          <div className="metric-sub">
            {snapshot ? `${snapshot.memory_used_gb} / ${snapshot.memory_total_gb} GB` : "--"}
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${snapshot?.memory_percent ?? 0}%`,
                background: "linear-gradient(90deg, #818cf8, #c084fc)",
              }}
            />
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="metric-sub">Drive C:</span>
            <HardDrive size={18} color="#34d399" />
          </div>
          <div className="metric-value">{snapshot ? `${snapshot.disk_percent}%` : "--"}</div>
          <div className="metric-sub">
            {snapshot ? `${snapshot.disk_free_gb} GB free of ${snapshot.disk_total_gb} GB` : "--"}
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${snapshot?.disk_percent ?? 0}%`,
                background: "linear-gradient(90deg, #34d399, #2dd4bf)",
              }}
            />
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="metric-sub">PC health</span>
            <ShieldCheck size={18} color="#34d399" />
          </div>
          <div className="metric-value">{snapshot ? `${snapshot.health_score}/100` : "--"}</div>
          <div className="metric-sub">
            <Wifi size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
            {snapshot ? `↑ ${snapshot.net_sent_kbps} / ↓ ${snapshot.net_recv_kbps} kbps` : "--"}
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${snapshot?.health_score ?? 0}%`,
                background: "linear-gradient(90deg, #10b981, #38bdf8)",
              }}
            />
          </div>
        </div>
      </div>

      <div className={EMBED ? undefined : "grid-main"}>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Activity size={18} color="#38bdf8" />
                Last minute and what comes next
              </h3>
              <span className={`pill ${snapshot?.is_anomaly ? "danger" : "ok"}`}>
                {snapshot?.is_anomaly ? "Needs attention" : "Normal"}
              </span>
            </div>
            <TelemetryChart history={history} forecast={forecast} />
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Rocket size={18} color="#818cf8" />
                Open an app
              </h3>
              {actionMsg && <span className="pill info">{actionMsg}</span>}
            </div>
            <div className="row" style={{ marginBottom: 14 }}>
              {apps.map((app) => (
                <button key={app} className="btn btn-sm" onClick={() => void handleLaunch(app)}>
                  <Play size={12} /> {app}
                </button>
              ))}
            </div>
            <div className="grid-3">
              <div className="card" style={{ padding: 12 }}>
                <div className="metric-sub">Automations on</div>
                <div style={{ fontSize: "1.25rem", fontWeight: 700, marginTop: 4 }}>
                  {workflows.filter((w) => w.enabled).length} / {workflows.length}
                </div>
                <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => onNavigate("pc")}>
                  Manage
                </button>
              </div>
              <div className="card" style={{ padding: 12 }}>
                <div className="metric-sub">Posts</div>
                <div style={{ fontSize: "1.25rem", fontWeight: 700, marginTop: 4 }}>
                  {pendingPosts} waiting · {scheduledPosts} scheduled
                </div>
                <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => onNavigate("social")}>
                  Open Social Studio
                </button>
              </div>
              <div className="card" style={{ padding: 12 }}>
                <div className="metric-sub">Running programs</div>
                <div style={{ fontSize: "1.25rem", fontWeight: 700, marginTop: 4 }}>
                  {snapshot?.process_count ?? "--"}
                </div>
                <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => onNavigate("pc")}>
                  See them
                </button>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Busiest programs</h3>
              <button className="btn btn-sm" onClick={() => onNavigate("pc")}>
                See all
              </button>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Process</th>
                    <th>PID</th>
                    <th>CPU</th>
                    <th>RAM</th>
                    <th>Load</th>
                  </tr>
                </thead>
                <tbody>
                  {processes.map((p) => (
                    <tr key={p.pid}>
                      <td>
                        {p.name}
                        {p.detail && <div className="metric-sub">{p.detail}</div>}
                      </td>
                      <td className="mono">{p.pid}</td>
                      <td>{p.cpu_percent}%</td>
                      <td>{p.memory_mb} MB</td>
                      <td>
                        <span className={`pill ${p.ml_profile.includes("heavy") ? "warn" : "info"}`}>
                          {p.ml_profile}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* the SkyDive page has its own Talk tab: one assistant, one microphone */}
        {!EMBED && <VoiceCopilot onNavigate={onNavigate} />}
      </div>
    </div>
  );
};
