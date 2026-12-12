"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowUp, Database, Download, Loader2, Mic, MicOff, Paperclip, Sparkles, Square } from "lucide-react";
import { toast } from "sonner";
import clsx from "clsx";
import { api, downloadExport } from "@/services/api";
import { useChat } from "@/stores/chat";
import { useSettings } from "@/stores/auth";
import { speak, useSpeechInput } from "@/hooks/useSpeech";
import Message from "./Message";

const SUGGESTIONS = [
  { title: "Summarize my documents", prompt: "Summarize the key points across my uploaded documents." },
  { title: "Write Python code", prompt: "Write a Python function that deduplicates a list of dicts by a key, with tests." },
  { title: "Generate SQL", prompt: "Write a SQL query to find the top 5 customers by revenue in the last 90 days." },
  { title: "Plan a project", prompt: "Break down launching a SaaS MVP into a 6-week plan with milestones." },
];

function Welcome({ onPick }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-1 flex-col items-center justify-center px-4 text-center">
      <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-sky-400 text-white shadow-xl shadow-brand-500/30">
        <Sparkles size={26} />
      </motion.div>
      <h1 className="bg-gradient-to-r from-brand-500 to-sky-400 bg-clip-text text-3xl font-semibold tracking-tight text-transparent sm:text-4xl">
        How can I help you today?
      </h1>
      <p className="mt-2 text-slate-500 dark:text-slate-400">Ask anything, or upload documents and chat with your knowledge base.</p>
      <div className="mt-8 grid w-full gap-3 sm:grid-cols-2">
        {SUGGESTIONS.map((s, i) => (
          <motion.button key={s.title} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * i }}
            onClick={() => onPick(s.prompt)} className="glass rounded-2xl p-4 text-left transition hover:-translate-y-0.5 hover:shadow-lg">
            <p className="text-sm font-medium">{s.title}</p>
            <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">{s.prompt}</p>
          </motion.button>
        ))}
      </div>
    </div>
  );
}

export default function ChatView() {
  const qc = useQueryClient();
  const { messages, streaming, error, conversationId, send, stop, regenerate } = useChat();
  const { useKnowledgeBase, speakReplies, set } = useSettings();
  const [input, setInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const bottom = useRef(null);
  const textarea = useRef(null);
  const fileInput = useRef(null);
  const wasStreaming = useRef(false);

  useEffect(() => {
    useChat.setState({ onConversationChange: () => qc.invalidateQueries({ queryKey: ["conversations"] }) });
  }, [qc]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: streaming ? "auto" : "smooth" }); }, [messages, streaming]);
  useEffect(() => { if (error) toast.error(error); }, [error]);
  useEffect(() => {
    if (wasStreaming.current && !streaming && speakReplies) {
      const last = messages[messages.length - 1];
      if (last?.role === "assistant") speak(last.content);
    }
    wasStreaming.current = streaming;
  }, [streaming, speakReplies, messages]);
  useEffect(() => {
    const t = textarea.current;
    if (t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 220) + "px"; }
  }, [input]);

  const onVoice = useCallback((text) => setInput((v) => (v ? v + " " : "") + text), []);
  const voice = useSpeechInput(onVoice);

  const submit = (text = input) => {
    if (!text.trim() || streaming) return;
    setInput("");
    send(text);
  };

  const upload = async (files) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const docs = await api.uploadDocuments(files);
      toast.success(`Indexing ${docs.length} file(s) into your knowledge base`);
      qc.invalidateQueries({ queryKey: ["documents"] });
      set({ useKnowledgeBase: true });
    } catch (e) {
      toast.error(e.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="relative flex h-full flex-col"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files); }}>
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-3xl border-2 border-dashed border-brand-500 bg-brand-500/10 text-lg font-medium text-brand-600 backdrop-blur-sm">
          Drop files to add them to your knowledge base
        </div>
      )}
      {conversationId && (
        <div className="flex items-center justify-end gap-1 px-4 pt-3">
          {["md", "txt", "pdf"].map((f) => (
            <button key={f} className="btn-ghost !px-2 !py-1 text-xs" onClick={() => downloadExport(conversationId, f).catch((e) => toast.error(e.message))}>
              <Download size={12} /> {f.toUpperCase()}
            </button>
          ))}
        </div>
      )}

      {messages.length === 0 ? <Welcome onPick={submit} /> : (
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8">
            {messages.map((m, i) => (
              <Message key={m.id} m={m} isLast={i === messages.length - 1} streaming={streaming}
                onRegenerate={regenerate} onEdit={(id, text) => send(text, { replaceFrom: id })} />
            ))}
            <div ref={bottom} />
          </div>
        </div>
      )}

      <div className="mx-auto w-full max-w-3xl px-4 pb-4">
        <div className="glass rounded-3xl p-2 shadow-xl shadow-black/5">
          <textarea ref={textarea} rows={1} value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
            placeholder={voice.listening ? "Listening…" : "Message Nova…"} aria-label="Message"
            className="max-h-56 w-full resize-none bg-transparent px-3 py-2 text-[15px] outline-none placeholder:text-slate-400" />
          <div className="flex items-center gap-1 px-1">
            <input ref={fileInput} type="file" multiple hidden accept=".pdf,.docx,.pptx,.xlsx,.csv,.txt,.md,.json"
              onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
            <button className="icon-btn" onClick={() => fileInput.current?.click()} disabled={uploading} aria-label="Attach files">
              {uploading ? <Loader2 size={16} className="animate-spin" /> : <Paperclip size={16} />}
            </button>
            {voice.supported && (
              <button className={clsx("icon-btn", voice.listening && "!bg-red-500/15 !text-red-500")} onClick={voice.toggle} aria-label="Voice input">
                {voice.listening ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
            )}
            <button onClick={() => set({ useKnowledgeBase: !useKnowledgeBase })}
              className={clsx("btn !px-2.5 !py-1 text-xs", useKnowledgeBase ? "bg-brand-500/15 text-brand-600 dark:text-brand-400" : "text-slate-400 hover:bg-black/5 dark:hover:bg-white/5")}>
              <Database size={13} /> Knowledge base {useKnowledgeBase ? "on" : "off"}
            </button>
            <div className="flex-1" />
            {streaming ? (
              <button className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-900" onClick={stop} aria-label="Stop generating">
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-brand-600 to-sky-500 text-white transition disabled:opacity-40"
                onClick={() => submit()} disabled={!input.trim()} aria-label="Send">
                <ArrowUp size={18} />
              </button>
            )}
          </div>
        </div>
        <p className="mt-2 text-center text-[11px] text-slate-400">AI can make mistakes. Check important information against the cited sources.</p>
      </div>
    </div>
  );
}
