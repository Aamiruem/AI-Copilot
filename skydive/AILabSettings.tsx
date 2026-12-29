import React, { useEffect, useState } from "react";
import { BrainCircuit, Save, SlidersHorizontal, Sparkles } from "lucide-react";
import { api } from "./api";

export const AILabSettings: React.FC = () => {
  const [stats, setStats] = useState<Record<string, Record<string, unknown>>>({});
  const [aiMode, setAiMode] = useState("hybrid");
  const [llmProvider, setLlmProvider] = useState("none");
  const [geminiModel, setGeminiModel] = useState("gemini-2.5-flash");
  const [geminiKey, setGeminiKey] = useState("");
  const [openaiModel, setOpenaiModel] = useState("gpt-4o-mini");
  const [openaiKey, setOpenaiKey] = useState("");
  const [ollamaUrl, setOllamaUrl] = useState("http://127.0.0.1:11434");
  const [ollamaModel, setOllamaModel] = useState("llama3.2");

  const [sampleText, setSampleText] = useState("");
  const [sampleIntent, setSampleIntent] = useState("pc_command");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadAll = async () => {
    const [mlRes, cfg] = await Promise.all([api.getMlStats(), api.getSettings()]);
    setStats(mlRes as Record<string, Record<string, unknown>>);
    setAiMode(String(cfg.ai_mode || "hybrid"));
    setLlmProvider(String(cfg.llm_provider || "none"));
    setGeminiModel(String(cfg.gemini_model || "gemini-2.5-flash"));
    setOpenaiModel(String(cfg.openai_model || "gpt-4o-mini"));
    setOllamaUrl(String(cfg.ollama_base_url || "http://127.0.0.1:11434"));
    setOllamaModel(String(cfg.ollama_model || "llama3.2"));
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleSaveSettings = async () => {
    const payload: Record<string, string> = {
      ai_mode: aiMode,
      llm_provider: llmProvider,
      gemini_model: geminiModel,
      openai_model: openaiModel,
      ollama_base_url: ollamaUrl,
      ollama_model: ollamaModel,
    };
    if (geminiKey.trim()) payload.gemini_api_key = geminiKey.trim();
    if (openaiKey.trim()) payload.openai_api_key = openaiKey.trim();
    await api.updateSettings(payload);
    setGeminiKey("");
    setOpenaiKey("");
    setStatusMsg("Saved AI & Hybrid LLM configuration.");
    await loadAll();
  };

  const handleTrainIntent = async () => {
    if (!sampleText.trim()) return;
    const res = await api.trainIntent(sampleText.trim(), sampleIntent);
    setSampleText("");
    setStatusMsg(`Retrained Intent Classifier (${String(res.sample_count)} samples, accuracy ${String(res.train_accuracy)}).`);
    await loadAll();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {statusMsg && <span className="pill ok" style={{ alignSelf: "flex-start" }}>{statusMsg}</span>}

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <BrainCircuit size={18} color="#38bdf8" />
              Active ML Engines Architecture
            </h3>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {["intent_classifier", "telemetry_ml", "rag_engine", "social_ml"].map((key) => {
              const block = stats[key] || {};
              return (
                <div key={key} className="card" style={{ padding: 12 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6, color: "var(--cyan)" }}>
                    {key.replace("_", " ").toUpperCase()}
                  </div>
                  <div className="mono" style={{ fontSize: "0.78rem", color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                    {JSON.stringify(block, null, 2)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <SlidersHorizontal size={18} color="#818cf8" />
                Hybrid AI &amp; LLM Provider Router
              </h3>
            </div>
            <div className="grid-2">
              <div>
                <label className="label">Operating Mode</label>
                <select className="select" value={aiMode} onChange={(e) => setAiMode(e.target.value)}>
                  <option value="hybrid">Hybrid (Offline ML + Optional LLM)</option>
                  <option value="offline">100% Offline Local ML Only</option>
                  <option value="cloud">Cloud LLM Primary (+ Offline Fallback)</option>
                </select>
              </div>
              <div>
                <label className="label">External / Local LLM Provider</label>
                <select className="select" value={llmProvider} onChange={(e) => setLlmProvider(e.target.value)}>
                  <option value="none">None (Skydive Native ML Only)</option>
                  <option value="ollama">Local Ollama</option>
                  <option value="gemini">Google Gemini API</option>
                  <option value="openai">OpenAI API</option>
                </select>
              </div>
            </div>

            {llmProvider === "gemini" && (
              <div className="grid-2" style={{ marginTop: 10 }}>
                <div>
                  <label className="label">Gemini Model</label>
                  <input className="input" value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} />
                </div>
                <div>
                  <label className="label">Gemini API Key (leave blank to keep existing)</label>
                  <input
                    className="input"
                    type="password"
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    placeholder="AIza..."
                  />
                </div>
              </div>
            )}

            {llmProvider === "openai" && (
              <div className="grid-2" style={{ marginTop: 10 }}>
                <div>
                  <label className="label">OpenAI Model</label>
                  <input className="input" value={openaiModel} onChange={(e) => setOpenaiModel(e.target.value)} />
                </div>
                <div>
                  <label className="label">OpenAI API Key (leave blank to keep existing)</label>
                  <input
                    className="input"
                    type="password"
                    value={openaiKey}
                    onChange={(e) => setOpenaiKey(e.target.value)}
                    placeholder="sk-..."
                  />
                </div>
              </div>
            )}

            {llmProvider === "ollama" && (
              <div className="grid-2" style={{ marginTop: 10 }}>
                <div>
                  <label className="label">Ollama Base URL</label>
                  <input className="input" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} />
                </div>
                <div>
                  <label className="label">Ollama Model</label>
                  <input className="input" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} />
                </div>
              </div>
            )}

            <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => void handleSaveSettings()}>
              <Save size={15} /> Save AI Configuration
            </button>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <Sparkles size={18} color="#34d399" />
                Online Intent Classifier Trainer
              </h3>
            </div>
            <p className="metric-sub" style={{ marginTop: 0 }}>
              Teach Skydive new natural-language command phrases and retrain the Calibrated LinearSVC model live.
            </p>
            <label className="label">Example Phrase</label>
            <input
              className="input"
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              placeholder="e.g., spin up my daily engagement check"
            />
            <label className="label" style={{ marginTop: 10 }}>Target Intent</label>
            <select className="select" value={sampleIntent} onChange={(e) => setSampleIntent(e.target.value)}>
              <option value="system_status">system_status</option>
              <option value="pc_command">pc_command</option>
              <option value="file_organize">file_organize</option>
              <option value="rag_query">rag_query</option>
              <option value="social_generate">social_generate</option>
              <option value="social_schedule">social_schedule</option>
              <option value="workflow_automate">workflow_automate</option>
              <option value="general_chat">general_chat</option>
            </select>
            <button className="btn btn-success" style={{ marginTop: 12 }} onClick={() => void handleTrainIntent()}>
              Add Sample &amp; Retrain Model
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
