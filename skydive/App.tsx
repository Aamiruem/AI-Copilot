import React, { useEffect, useState } from "react";
import {
  Activity,
  BookOpen,
  BrainCircuit,
  Cpu,
  Share2,
  SlidersHorizontal,
} from "lucide-react";
import { api, type TelemetryForecast, type TelemetrySnapshot } from "./api";
import { AILabSettings } from "./AILabSettings";
import { MissionControl } from "./MissionControl";
import { NeuralMemory } from "./NeuralMemory";
import { PCAutomation } from "./PCAutomation";
import { SocialStudio } from "./SocialStudio";

type NavTab = "overview" | "pc" | "social" | "rag" | "ailab";

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
  { id: "overview", label: "Mission Control", icon: <Activity size={17} /> },
  { id: "pc", label: "PC & Automation", icon: <Cpu size={17} /> },
  { id: "social", label: "Social AI Studio", icon: <Share2 size={17} /> },
  { id: "rag", label: "Neural RAG Memory", icon: <BookOpen size={17} /> },
  { id: "ailab", label: "AI/ML Lab & Settings", icon: <SlidersHorizontal size={17} /> },
];

export const App: React.FC = () => {
  const [tab, setTab] = useState<NavTab>("overview");
  const [snapshot, setSnapshot] = useState<TelemetrySnapshot | null>(null);
  const [history, setHistory] = useState<TelemetrySnapshot[]>([]);
  const [forecast, setForecast] = useState<TelemetryForecast | null>(null);
  const [streamStatus, setStreamStatus] = useState<"connecting" | "live" | "offline">("connecting");

  useEffect(() => {
    void api
      .getTelemetryHistory()
      .then((res) => setHistory(res.items))
      .catch(() => null);

    void api
      .getTelemetry()
      .then((res) => {
        setSnapshot(res.snapshot);
        setForecast(res.forecast);
        setHistory((prev) => [...prev.slice(-29), res.snapshot]);
      })
      .catch(() => setStreamStatus("offline"));

    const es = new EventSource("/api/stream/telemetry");
    es.onopen = () => setStreamStatus("live");
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          snapshot: TelemetrySnapshot;
          forecast: TelemetryForecast;
        };
        setSnapshot(parsed.snapshot);
        setForecast(parsed.forecast);
        setHistory((prev) => [...prev.slice(-29), parsed.snapshot]);
        setStreamStatus("live");
      } catch {
        // ignore malformed chunk
      }
    };
    es.onerror = () => setStreamStatus("offline");
    return () => es.close();
  }, []);

  const currentNav = NAV_ITEMS.find((n) => n.id === tab) ?? NAV_ITEMS[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-orb">SD</div>
          <div>
            <div className="brand-title">Skydive AI OS</div>
            <div className="brand-sub">PC + Social Neural Hub</div>
          </div>
        </div>

        <nav className="nav-list">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              className={`nav-btn ${tab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span>Telemetry Stream</span>
            <span className={`pill ${streamStatus === "live" ? "ok" : streamStatus === "connecting" ? "warn" : "danger"}`}>
              {streamStatus.toUpperCase()}
            </span>
          </div>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span>ML Health</span>
            <strong>{snapshot ? `${snapshot.health_score}/100` : "--"}</strong>
          </div>
          <div style={{ color: "var(--text-muted)", fontSize: "0.73rem" }}>
            Hybrid ML: LinearSVC · IsolationForest · LSA RAG · GBR
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <h1 className="page-title">{currentNav.label}</h1>
            <p className="page-subtitle">
              Original Full-Stack AI/ML platform for guarded Windows PC control &amp; automated social publishing
            </p>
          </div>
          <div className="status-pills">
            <span className="pill info">
              <BrainCircuit size={14} /> 4 Active ML Models
            </span>
            <span className={`pill ${snapshot?.is_anomaly ? "danger" : "ok"}`}>
              {snapshot?.is_anomaly ? "Telemetry Alert" : "Workstation Nominal"}
            </span>
          </div>
        </header>

        {tab === "overview" && (
          <MissionControl
            snapshot={snapshot}
            history={history}
            forecast={forecast}
            onNavigate={(next) => setTab(next as NavTab)}
          />
        )}
        {tab === "pc" && <PCAutomation />}
        {tab === "social" && <SocialStudio />}
        {tab === "rag" && <NeuralMemory />}
        {tab === "ailab" && <AILabSettings />}
      </main>
    </div>
  );
};

export default App;
