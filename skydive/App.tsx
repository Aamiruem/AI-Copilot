import React, { useEffect, useState } from "react";
import {
  Activity,
  BookOpen,
  Link2,
  Cpu,
  Share2,
  SlidersHorizontal,
} from "lucide-react";
import { api, type TelemetryForecast, type TelemetrySnapshot } from "./api";
import { autopilot, EMBED, onSection, tellPage } from "./bridge";
import { AILabSettings } from "./AILabSettings";
import { MissionControl } from "./MissionControl";
import { NeuralMemory } from "./NeuralMemory";
import { PCAutomation } from "./PCAutomation";
import { SocialStudio } from "./SocialStudio";

type NavTab = "overview" | "pc" | "social" | "rag" | "ailab";

const NAV_ITEMS: Array<{ id: NavTab; label: string; about: string; icon: React.ReactNode }> = [
  { id: "overview", label: "Mission Control", about: EMBED ? "This PC right now" : "This PC right now, and your copilot", icon: <Activity size={17} /> },
  { id: "pc", label: "PC & Automation", about: "Commands, programs, automations and files", icon: <Cpu size={17} /> },
  { id: "social", label: "Social AI Studio", about: "Write, schedule and publish your posts", icon: <Share2 size={17} /> },
  { id: "rag", label: "Neural RAG Memory", about: "Search your own notes and documents", icon: <BookOpen size={17} /> },
  { id: "ailab", label: "AI/ML Lab & Settings", about: "Connect an AI and teach the copilot", icon: <SlidersHorizontal size={17} /> },
];

export const App: React.FC = () => {
  const [tab, setTab] = useState<NavTab>(() => {
    const saved = EMBED ?? localStorage.getItem("skydive.tab");
    return NAV_ITEMS.find((n) => n.id === saved)?.id ?? "overview";
  });
  useEffect(() => {
    if (!EMBED) localStorage.setItem("skydive.tab", tab);
  }, [tab]);
  // Inside Autopilot's SkyDive page the section is chosen there, so a jump goes through it and its tabs stay right.
  const openTab = (next: NavTab) => (EMBED ? tellPage({ tab: next }) : setTab(next));
  useEffect(() => {
    if (!EMBED) return undefined;
    document.documentElement.classList.add("embed");
    const box = document.getElementById("root")!;
    const size = new ResizeObserver(() => tellPage({ height: Math.ceil(box.getBoundingClientRect().height) }));
    size.observe(box);
    // the frame is as tall as its content, so dialogs open next to where the person clicked, not in its far middle
    const near = (e: PointerEvent) => document.documentElement.style.setProperty("--near", `${e.pageY}px`);
    window.addEventListener("pointerdown", near, true);
    const stop = onSection((next) => {
      const found = NAV_ITEMS.find((n) => n.id === next);
      if (found) setTab(found.id);
    });
    return () => {
      stop();
      size.disconnect();
      window.removeEventListener("pointerdown", near, true);
    };
  }, []);
  const [linked, setLinked] = useState(false);
  useEffect(() => void autopilot.linked().then(setLinked), []);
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
      {!EMBED && <aside className="sidebar">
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
            <span>Live readings</span>
            <span className={`pill ${streamStatus === "live" ? "ok" : streamStatus === "connecting" ? "warn" : "danger"}`}>
              {streamStatus.toUpperCase()}
            </span>
          </div>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span>PC health</span>
            <strong>{snapshot ? `${snapshot.health_score}/100` : "--"}</strong>
          </div>
        </div>
      </aside>}

      <main className="main-area">
        <header className="topbar">
          <div>
            <h1 className="page-title">{currentNav.label}</h1>
            <p className="page-subtitle">
              {currentNav.about}
            </p>
          </div>
          <div className="status-pills">
            {linked && !EMBED && (
              <span className="pill info" title="Real posting and AI answers use your signed-in Autopilot">
                <Link2 size={14} /> Linked to Autopilot
              </span>
            )}
            {EMBED && tab !== "pc" ? null : snapshot?.is_anomaly ? (
              snapshot.anomaly_reasons.map((r) => (
                <button key={r} className="pill danger" style={{ cursor: "pointer" }} onClick={() => openTab("pc")}>
                  {r}
                </button>
              ))
            ) : (
              <span className="pill ok">{snapshot ? "PC is fine" : "Reading…"}</span>
            )}
          </div>
        </header>

        {tab === "overview" && (
          <MissionControl
            snapshot={snapshot}
            history={history}
            forecast={forecast}
            onNavigate={(next) => openTab(next as NavTab)}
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
