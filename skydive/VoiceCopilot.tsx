import React, { useEffect, useRef, useState } from "react";
import { Check, Mic, MicOff, Send, Sparkles, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { autopilot } from "./bridge";
import { api, type ChatMessage, type CommandAuditItem } from "./api";

interface Props {
  onNavigate?: (tab: string) => void;
  compact?: boolean;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const QUICK_PROMPTS = [
  "How is my PC doing?",
  "Check disk space",
  "Show my IP address",
  "Look at my Downloads folder",
  "Show my post queue",
];

export const VoiceCopilot: React.FC<Props> = ({ onNavigate, compact = false }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingDecisions, setPendingDecisions] = useState<Record<string, CommandAuditItem>>({});
  const recRef = useRef<SpeechRecognitionInstance | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);

  const loadHistory = async () => {
    try {
      const res = await api.getChatHistory();
      setMessages(res.messages);
    } catch {
      // ignore initial load hiccup
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [messages]);

  const speakText = (text: string) => {
    if (!ttsEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const cleaned = text.replace(/[*`#]/g, "").slice(0, 320);
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.rate = 1.04;
    window.speechSynthesis.speak(utter);
  };

  const sendMessage = async (textOverride?: string, isVoice = false) => {
    const query = (textOverride ?? input).trim();
    if (!query || loading) return;
    setError(null);
    if (!textOverride) setInput("");
    setLoading(true);
    try {
      const res = await api.chatAssistant(query, isVoice);
      let answer = res.message.content;
      // Skydive answers PC questions itself. Anything that needs an AI, when Skydive has none, goes to Autopilot's.
      if (
        res.engine === "skydive-ml-offline" &&
        ["general_chat", "social_generate"].includes(res.intent) &&
        (await autopilot.linked())
      ) {
        const past = messages.map((m) => ({ role: m.role, content: m.content }));
        const better = await autopilot.ask(query, past);
        if (better.reply.trim()) {
          answer = better.reply;
          await api.replaceAnswer(res.message.id, answer, "Autopilot AI");
        }
      }
      speakText(answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send command");
    } finally {
      await loadHistory();
      setLoading(false);
    }
  };

  const toggleVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setError("This browser cannot listen. Use Chrome or Edge, or type below.");
      return;
    }

    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }

    const rec = new SpeechCtor();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = "en-IN"; // understands Indian and other English accents, and Hindi words in between
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setInput(transcript);
        void sendMessage(transcript, true);
      }
    };
    rec.onerror = (ev) => {
      setError(`Voice capture error: ${ev.error}`);
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setError(null);
    setListening(true);
    rec.start();
  };

  const handleApprove = async (cmdId: string) => {
    try {
      const res = await api.approveCommand(cmdId);
      setPendingDecisions((prev) => ({ ...prev, [cmdId]: res }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    }
  };

  const handleReject = async (cmdId: string) => {
    try {
      const res = await api.rejectCommand(cmdId);
      setPendingDecisions((prev) => ({ ...prev, [cmdId]: res }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rejection failed");
    }
  };

  const handleClear = async () => {
    await api.clearChatHistory();
    setMessages([]);
  };

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">
          <Sparkles size={18} color="#38bdf8" />
          Copilot
        </h3>
        <div className="row">
          <button
            className={`btn btn-sm ${ttsEnabled ? "btn-primary" : ""}`}
            onClick={() => setTtsEnabled((v) => !v)}
            title="Toggle Voice Readout"
          >
            {ttsEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            {ttsEnabled ? "Voice on" : "Voice off"}
          </button>
          <button className="btn btn-sm" onClick={handleClear} title="Clear History">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <div className="row" style={{ marginBottom: 12 }}>
        {QUICK_PROMPTS.slice(0, compact ? 3 : 5).map((p) => (
          <button key={p} className="btn btn-sm" onClick={() => void sendMessage(p)}>
            {p}
          </button>
        ))}
      </div>

      <div className="chat-feed" ref={feedRef} style={compact ? { maxHeight: 300 } : undefined}>
        {messages.length === 0 && (
          <div style={{ color: "var(--text-secondary)", fontSize: "0.86rem", padding: "12px 4px" }}>
            Ask anything, or press the microphone and speak. I can check this PC, open apps, look through your
            files and search your notes.
          </div>
        )}

        {messages.map((m) => {
          const cmdRes = m.metadata?.action_data?.command_result as CommandAuditItem | undefined;
          const resolvedCmd = cmdRes ? pendingDecisions[cmdRes.id] || cmdRes : undefined;
          return (
            <div key={m.id} className={`chat-msg ${m.role}`}>
              <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                <span style={{ fontWeight: 700, fontSize: "0.78rem", color: m.role === "user" ? "var(--cyan)" : "var(--indigo)" }}>
                  {m.role === "user" ? (m.metadata?.voice ? "YOU (VOICE)" : "YOU") : "SKYDIVE AI"}
                </span>
                <div className="row">
                  {m.metadata?.engine && m.metadata.engine !== "skydive-ml-offline" && (
                    <span className="pill">{m.metadata.engine}</span>
                  )}
                </div>
              </div>

              <div style={{ whiteSpace: "pre-wrap" }}>{m.content}</div>

              {resolvedCmd && resolvedCmd.status === "pending_approval" && (
                <div
                  style={{
                    marginTop: 10,
                    padding: 10,
                    borderRadius: 10,
                    border: "1px solid rgba(251, 191, 36, 0.4)",
                    background: "rgba(245, 158, 11, 0.08)",
                  }}
                >
                  <div style={{ fontSize: "0.8rem", marginBottom: 8 }}>
                    Pending confirmation: <code className="mono">{resolvedCmd.command}</code>
                  </div>
                  <div className="row">
                    <button className="btn btn-success btn-sm" onClick={() => void handleApprove(resolvedCmd.id)}>
                      <Check size={14} /> Approve &amp; Run
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={() => void handleReject(resolvedCmd.id)}>
                      <X size={14} /> Reject
                    </button>
                  </div>
                </div>
              )}

              {resolvedCmd && pendingDecisions[resolvedCmd.id] && resolvedCmd.status !== "pending_approval" && (
                <div className="terminal-box" style={{ marginTop: 8 }}>
                  Status: {resolvedCmd.status} (exit {resolvedCmd.exit_code})
                  {resolvedCmd.stdout ? `\n${resolvedCmd.stdout}` : ""}
                  {resolvedCmd.stderr ? `\nERR: ${resolvedCmd.stderr}` : ""}
                </div>
              )}

              {m.metadata?.action_type === "social_generate" && onNavigate && (
                <div style={{ marginTop: 8 }}>
                  <button className="btn btn-sm btn-primary" onClick={() => onNavigate("social")}>
                    Open Social AI Studio
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && (
        <div style={{ color: "var(--rose)", fontSize: "0.82rem", marginTop: 8 }}>{error}</div>
      )}

      <div className="row" style={{ marginTop: 12, flexWrap: "nowrap" }}>
        <button
          className={`btn ${listening ? "btn-danger voice-pulse" : ""}`}
          onClick={toggleVoice}
          title={listening ? "Stop listening" : "Voice Command"}
        >
          {listening ? <MicOff size={17} /> : <Mic size={17} />}
        </button>
        <input
          className="input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void sendMessage();
          }}
          aria-label="Message" placeholder="Ask or tell Skydive something"
        />
        <button className="btn btn-primary" disabled={loading} onClick={() => void sendMessage()}>
          <Send size={16} /> {loading ? "Thinking..." : "Send"}
        </button>
      </div>
    </div>
  );
};
