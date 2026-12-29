import React, { useEffect, useState } from "react";
import {
  CalendarClock,
  Check,
  Flame,
  PlugZap,
  Send,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import {
  api,
  type EngagementPrediction,
  type SocialConnector,
  type SocialPost,
  type SocialVariant,
} from "./api";

const PLATFORMS = ["linkedin", "x", "instagram", "youtube", "discord", "slack"];

export const SocialStudio: React.FC = () => {
  const [topic, setTopic] = useState("Building an original AI PC & Social OS with Python and React");
  const [platform, setPlatform] = useState("linkedin");
  const [tone, setTone] = useState("builder");
  const [mediaType, setMediaType] = useState("image");
  const [variants, setVariants] = useState<SocialVariant[]>([]);
  const [heatmap, setHeatmap] = useState<Array<{ hour: number; label: string; score: number; is_peak: boolean }>>([]);
  const [generating, setGenerating] = useState(false);

  const [draftContent, setDraftContent] = useState("");
  const [draftHour, setDraftHour] = useState(10);
  const [livePred, setLivePred] = useState<EngagementPrediction | null>(null);

  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [connectors, setConnectors] = useState<SocialConnector[]>([]);
  const [selectedConnector, setSelectedConnector] = useState("conn-local-sim");

  const [connName, setConnName] = useState("");
  const [connType, setConnType] = useState("discord");
  const [connWebhook, setConnWebhook] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = async () => {
    const [pRes, cRes, hRes] = await Promise.all([
      api.getSocialPosts(),
      api.getConnectors(),
      api.getSocialHeatmap(platform),
    ]);
    setPosts(pRes.posts);
    setConnectors(cRes.connectors);
    setHeatmap(hRes.hours);
  };

  useEffect(() => {
    void loadData();
  }, [platform]);

  useEffect(() => {
    if (!draftContent.trim()) {
      setLivePred(null);
      return;
    }
    const timer = setTimeout(() => {
      void api
        .predictEngagement({ content: draftContent, platform, media_type: mediaType, hour: draftHour })
        .then(setLivePred)
        .catch(() => null);
    }, 250);
    return () => clearTimeout(timer);
  }, [draftContent, platform, mediaType, draftHour]);

  const handleGenerate = async () => {
    setGenerating(true);
    setMsg(null);
    try {
      const res = await api.generateSocial({
        topic,
        platform,
        tone,
        goal: "engagement",
        media_type: mediaType,
        variants: 3,
      });
      setVariants(res.variants);
      setHeatmap(res.heatmap);
      if (res.variants[0]) {
        setDraftContent(res.variants[0].content);
        setDraftHour(res.variants[0].recommended_hour);
      }
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setGenerating(false);
    }
  };

  const handleQueuePost = async (content: string, status: string, hour: number) => {
    const targetDate = new Date();
    targetDate.setHours(hour, 0, 0, 0);
    if (targetDate.getTime() <= Date.now()) {
      targetDate.setDate(targetDate.getDate() + 1);
    }
    await api.createSocialPost({
      platform,
      topic,
      content,
      media_type: mediaType,
      status,
      scheduled_at: status === "scheduled" ? targetDate.toISOString() : null,
      connector_id: selectedConnector,
    });
    setMsg(`Saved post to queue (${status}).`);
    await loadData();
  };

  const handleAddConnector = async () => {
    if (!connName.trim() || !connWebhook.trim()) return;
    await api.createConnector({
      name: connName.trim(),
      platform,
      connector_type: connType,
      config: { webhook_url: connWebhook.trim() },
    });
    setConnName("");
    setConnWebhook("");
    setMsg("Added social connector.");
    await loadData();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {msg && <span className="pill info" style={{ alignSelf: "flex-start" }}>{msg}</span>}

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Wand2 size={18} color="#38bdf8" />
              AI Social Campaign Generator
            </h3>
            <span className="pill info">GradientBoosting ML Scorer</span>
          </div>

          <label className="label">Topic / Campaign Idea</label>
          <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} />

          <div className="grid-3" style={{ marginTop: 10 }}>
            <div>
              <label className="label">Platform</label>
              <select className="select" value={platform} onChange={(e) => setPlatform(e.target.value)}>
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>{p.toUpperCase()}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Voice / Tone</label>
              <select className="select" value={tone} onChange={(e) => setTone(e.target.value)}>
                <option value="builder">Builder</option>
                <option value="storytelling">Storytelling</option>
                <option value="tactical">Tactical</option>
              </select>
            </div>
            <div>
              <label className="label">Media Type</label>
              <select className="select" value={mediaType} onChange={(e) => setMediaType(e.target.value)}>
                <option value="image">Image / Screenshot</option>
                <option value="video">Short Demo Video</option>
                <option value="carousel">Carousel</option>
                <option value="none">Text Only</option>
              </select>
            </div>
          </div>

          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" disabled={generating} onClick={() => void handleGenerate()}>
              <Sparkles size={15} /> {generating ? "Synthesizing..." : "Generate 3 ML-Ranked Variants"}
            </button>
          </div>

          <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            {variants.map((v) => (
              <div key={v.variant} className="card" style={{ padding: 12 }}>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                  <div className="row">
                    <span className="pill ok">Score {v.prediction.score}/100 ({v.prediction.tier})</span>
                    <span className="pill">{v.tone}</span>
                    <span className="pill info">Peak {String(v.recommended_hour).padStart(2, "0")}:00</span>
                  </div>
                  <div className="row">
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setDraftContent(v.content);
                        setDraftHour(v.recommended_hour);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => void handleQueuePost(v.content, "pending_approval", v.recommended_hour)}
                    >
                      Queue Approval
                    </button>
                  </div>
                </div>
                <div style={{ whiteSpace: "pre-wrap", fontSize: "0.84rem" }}>{v.content}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Flame size={18} color="#fbbf24" />
                Live ML Engagement Lab
              </h3>
              {livePred && (
                <span className={`pill ${livePred.score >= 75 ? "ok" : livePred.score >= 55 ? "warn" : "danger"}`}>
                  {livePred.score}/100 · {livePred.tier}
                </span>
              )}
            </div>

            <label className="label">Post Composer &amp; Real-time Scoring</label>
            <textarea
              className="textarea"
              style={{ minHeight: 130 }}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder="Write or load a generated post to inspect real-time ML engagement factors..."
            />

            <div className="row" style={{ marginTop: 10, justifyContent: "space-between" }}>
              <div className="row">
                <label className="label" style={{ margin: 0 }}>Target Hour:</label>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={23}
                  style={{ width: 72 }}
                  value={draftHour}
                  onChange={(e) => setDraftHour(Math.min(23, Math.max(0, Number(e.target.value) || 0)))}
                />
              </div>
              <div className="row">
                <button
                  className="btn btn-sm"
                  disabled={!draftContent.trim()}
                  onClick={() => void handleQueuePost(draftContent, "pending_approval", draftHour)}
                >
                  Save for Approval
                </button>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={!draftContent.trim()}
                  onClick={() => void handleQueuePost(draftContent, "scheduled", draftHour)}
                >
                  <CalendarClock size={14} /> Schedule Peak
                </button>
              </div>
            </div>

            {livePred && livePred.suggestions.length > 0 && (
              <ul style={{ margin: "12px 0 0", paddingLeft: 18, color: "var(--amber)", fontSize: "0.82rem" }}>
                {livePred.suggestions.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">24-Hour Peak Engagement Heatmap ({platform.toUpperCase()})</h3>
            </div>
            <div className="heatmap-grid">
              {heatmap.map((h) => {
                const alpha = Math.max(0.08, h.score / 100);
                return (
                  <div
                    key={h.hour}
                    className="heat-cell"
                    style={{
                      background: `rgba(56, 189, 248, ${(alpha * 0.45).toFixed(2)})`,
                      borderColor: h.is_peak ? "var(--cyan)" : "rgba(148,163,184,0.16)",
                      cursor: "pointer",
                    }}
                    onClick={() => setDraftHour(h.hour)}
                    title={`Click to set target hour ${h.label}`}
                  >
                    <div style={{ fontWeight: 700 }}>{h.label}</div>
                    <div style={{ color: "var(--text-secondary)" }}>{Math.round(h.score)}%</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Approval Queue &amp; Scheduled Calendar</h3>
            <select
              className="select"
              style={{ width: 220 }}
              value={selectedConnector}
              onChange={(e) => setSelectedConnector(e.target.value)}
            >
              {connectors.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, maxHeight: 360, overflowY: "auto" }}>
            {posts.length === 0 && (
              <div className="metric-sub">No posts in queue yet. Generate variants above to get started.</div>
            )}
            {posts.map((p) => (
              <div key={p.id} className="card" style={{ padding: 12 }}>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <div className="row">
                    <span className="pill info">{p.platform.toUpperCase()}</span>
                    <span className={`pill ${p.status === "published" || p.status === "simulated" ? "ok" : p.status === "failed" ? "danger" : "warn"}`}>
                      {p.status}
                    </span>
                    <span className="pill">ML {p.predicted_score}/100</span>
                  </div>
                  <div className="row">
                    {p.status === "pending_approval" && (
                      <button
                        className="btn btn-sm btn-success"
                        onClick={() => void api.updateSocialPost(p.id, "scheduled", p.scheduled_at).then(loadData)}
                      >
                        <Check size={13} /> Approve
                      </button>
                    )}
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => void api.publishSocialPost(p.id, selectedConnector).then(loadData)}
                    >
                      <Send size={13} /> Publish
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => void api.deleteSocialPost(p.id).then(loadData)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div style={{ whiteSpace: "pre-wrap", fontSize: "0.84rem" }}>{p.content}</div>
                {p.delivery_log && (
                  <div className="metric-sub" style={{ marginTop: 6 }}>{p.delivery_log}</div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <PlugZap size={18} color="#34d399" />
              Publishing Connectors (Webhooks &amp; Official APIs)
            </h3>
          </div>
          <div className="grid-3" style={{ marginBottom: 10 }}>
            <input
              className="input"
              placeholder="Connector name..."
              value={connName}
              onChange={(e) => setConnName(e.target.value)}
            />
            <select className="select" value={connType} onChange={(e) => setConnType(e.target.value)}>
              <option value="discord">Discord Webhook</option>
              <option value="slack">Slack Webhook</option>
              <option value="webhook">Generic JSON Webhook (Zapier/n8n/Make)</option>
            </select>
            <button className="btn btn-primary" onClick={() => void handleAddConnector()}>
              Add Connector
            </button>
          </div>
          <input
            className="input"
            placeholder="https://discord.com/api/webhooks/... or https://hooks.slack.com/..."
            value={connWebhook}
            onChange={(e) => setConnWebhook(e.target.value)}
          />

          <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
            {connectors.map((c) => (
              <div key={c.id} className="card" style={{ padding: 10 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <strong>{c.name}</strong> <span className="pill">{c.connector_type}</span>
                  </div>
                  {c.id !== "conn-local-sim" && (
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => void api.deleteConnector(c.id).then(loadData)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
