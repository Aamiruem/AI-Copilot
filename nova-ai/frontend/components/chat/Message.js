"use client";
import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { motion } from "framer-motion";
import { Bot, Check, Copy, FileText, Pencil, RefreshCw, ThumbsDown, ThumbsUp, Volume2 } from "lucide-react";
import { toast } from "sonner";
import clsx from "clsx";
import { api } from "@/services/api";
import { speak } from "@/hooks/useSpeech";

const AGENT_LABELS = {
  general: "Assistant", rag: "RAG Agent", coding: "Coding Agent", sql: "SQL Agent",
  data: "Data Analyst Agent", writing: "Writing Agent", planning: "Planning Agent",
};

function CodeBlock({ className, children, ...props }) {
  const [copied, setCopied] = useState(false);
  const lang = /language-(\w+)/.exec(className || "")?.[1];
  const text = () => {
    const walk = (n) => (typeof n === "string" ? n : Array.isArray(n) ? n.map(walk).join("") : n?.props ? walk(n.props.children) : "");
    return walk(children);
  };
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-white/10">
      <div className="flex items-center justify-between bg-[#161b22] px-3 py-1.5 text-xs text-slate-400">
        <span>{lang || "code"}</span>
        <button className="flex items-center gap-1 hover:text-white"
          onClick={() => { navigator.clipboard.writeText(text()); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="!my-0 !rounded-none"><code className={className} {...props}>{children}</code></pre>
    </div>
  );
}

const mdComponents = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children, ...props }) =>
    className?.includes("language-") || String(children).includes("\n")
      ? <CodeBlock className={className} {...props}>{children}</CodeBlock>
      : <code {...props}>{children}</code>,
};

function Citations({ items }) {
  if (!items?.length) return null;
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {items.map((c) => (
        <div key={c.index} className="glass rounded-xl p-2.5 text-xs" title={c.snippet}>
          <div className="flex items-center gap-1.5 font-medium">
            <span className="flex h-5 w-5 items-center justify-center rounded-md bg-brand-500/20 text-[11px] text-brand-600 dark:text-brand-400">{c.index}</span>
            <FileText size={12} className="shrink-0" />
            <span className="truncate">{c.filename}</span>
            {c.page && <span className="text-slate-400">p.{c.page}</span>}
            <span className="ml-auto text-slate-400">{Math.round(c.score * 100)}%</span>
          </div>
          <p className="mt-1 line-clamp-2 text-slate-500 dark:text-slate-400">{c.snippet}</p>
        </div>
      ))}
    </div>
  );
}

function Message({ m, isLast, streaming, onRegenerate, onEdit }) {
  const [vote, setVote] = useState(m.feedback || 0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);
  const saved = m.id && !String(m.id).startsWith("tmp-");

  const sendFeedback = async (v) => {
    const next = vote === v ? 0 : v;
    setVote(next);
    await api.feedback(m.id, next).catch(() => toast.error("Could not save feedback"));
  };

  if (m.role === "user") {
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="group flex justify-end">
        {editing ? (
          <div className="w-full max-w-[85%]">
            <textarea className="input min-h-[80px]" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <div className="mt-2 flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setEditing(false)}>Cancel</button>
              <button className="btn-primary" onClick={() => { setEditing(false); onEdit(m.id, draft); }}>Save & send</button>
            </div>
          </div>
        ) : (
          <div className="flex max-w-[85%] items-start gap-1">
            {!streaming && saved && (
              <button className="icon-btn mt-1 opacity-0 group-hover:opacity-100" onClick={() => setEditing(true)} aria-label="Edit message"><Pencil size={14} /></button>
            )}
            <div className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-gradient-to-br from-brand-600 to-brand-500 px-4 py-2.5 text-[15px] text-white shadow-md">
              {m.content}
            </div>
          </div>
        )}
      </motion.div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="group flex gap-3">
      <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-sky-400 text-white"><Bot size={16} /></div>
      <div className="min-w-0 flex-1">
        {m.meta?.agent && <p className="mb-1 text-xs font-medium text-brand-600 dark:text-brand-400">{AGENT_LABELS[m.meta.agent] || m.meta.agent}</p>}
        <div className={clsx("prose-chat", m.pending && "cursor-blink", m.failed && "text-red-500")}>
          {m.content ? (
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { ignoreMissing: true }]]} components={mdComponents}>
              {m.content}
            </ReactMarkdown>
          ) : m.pending ? <span className="text-slate-400">Thinking</span> : null}
        </div>
        <Citations items={m.citations} />
        {!m.pending && m.content && (
          <div className="mt-2 flex items-center gap-0.5 text-slate-400 opacity-70 transition group-hover:opacity-100">
            <button className="icon-btn" onClick={() => { navigator.clipboard.writeText(m.content); toast.success("Copied"); }} aria-label="Copy"><Copy size={14} /></button>
            <button className="icon-btn" onClick={() => speak(m.content)} aria-label="Read aloud"><Volume2 size={14} /></button>
            {saved && <>
              <button className={clsx("icon-btn", vote === 1 && "text-emerald-500")} onClick={() => sendFeedback(1)} aria-label="Good response"><ThumbsUp size={14} /></button>
              <button className={clsx("icon-btn", vote === -1 && "text-red-500")} onClick={() => sendFeedback(-1)} aria-label="Bad response"><ThumbsDown size={14} /></button>
            </>}
            {isLast && !streaming && <button className="icon-btn" onClick={onRegenerate} aria-label="Regenerate"><RefreshCw size={14} /></button>}
            {m.meta?.latency_ms && <span className="ml-2 text-[11px]">{(m.meta.latency_ms / 1000).toFixed(1)}s · {m.meta.model}</span>}
          </div>
        )}
      </div>
    </motion.div>
  );
}

export default memo(Message);
