"use client";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Loader2, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import clsx from "clsx";
import AppShell from "@/components/AppShell";
import PageHeader from "@/components/PageHeader";
import { api } from "@/services/api";

const STATUS = {
  queued: "bg-slate-500/15 text-slate-500", processing: "bg-amber-500/15 text-amber-600",
  ready: "bg-emerald-500/15 text-emerald-600", failed: "bg-red-500/15 text-red-500",
};
const size = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

function Knowledge() {
  const qc = useQueryClient();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const { data: docs = [], isLoading, error } = useQuery({
    queryKey: ["documents"], queryFn: api.documents,
    refetchInterval: (q) => (q.state.data?.some((d) => ["queued", "processing"].includes(d.status)) ? 2000 : false),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["documents"] });
  const upload = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    try { await api.uploadDocuments(files); toast.success("Upload complete — indexing started"); refresh(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const act = (fn, msg) => async () => { try { await fn(); if (msg) toast.success(msg); refresh(); } catch (e) { toast.error(e.message); } };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
        <PageHeader title="Knowledge Base" subtitle="Documents you upload are chunked, embedded and searchable in chat with citations." />
        <div onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files); }}
          className={clsx("glass flex cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed p-10 text-center transition",
            drag ? "border-brand-500 bg-brand-500/10" : "border-black/10 dark:border-white/10")}>
          {busy ? <Loader2 className="animate-spin text-brand-500" size={32} /> : <UploadCloud className="text-brand-500" size={32} />}
          <p className="mt-3 font-medium">Drop files here or click to upload</p>
          <p className="mt-1 text-xs text-slate-400">PDF, DOCX, PPTX, XLSX, CSV, TXT, MD · up to 25 MB each · multiple files</p>
          <input ref={input} type="file" multiple hidden accept=".pdf,.docx,.pptx,.xlsx,.csv,.txt,.md,.json"
            onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
        </div>
        <div className="mt-6 glass overflow-hidden rounded-2xl">
          {isLoading && <p className="p-6 text-sm text-slate-400">Loading documents…</p>}
          {error && <p className="p-6 text-sm text-red-500">{error.message}</p>}
          {!isLoading && !docs.length && <p className="p-6 text-sm text-slate-400">No documents yet.</p>}
          {docs.map((d) => (
            <div key={d.id} className="flex items-center gap-3 border-b border-black/5 px-4 py-3 last:border-0 dark:border-white/5">
              <FileText size={18} className="shrink-0 text-brand-500" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{d.filename}</p>
                <p className="truncate text-xs text-slate-400">
                  {size(d.size_bytes)} · {d.num_chunks} chunks · {new Date(d.created_at).toLocaleString()}
                  {d.error && <span className="text-red-500"> · {d.error}</span>}
                </p>
              </div>
              <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium", STATUS[d.status])}>{d.status}</span>
              <button className="icon-btn" title="Re-index" onClick={act(() => api.reindexDocument(d.id), "Re-indexing")}><RefreshCw size={15} /></button>
              <button className="icon-btn" title="Delete" onClick={() => confirm(`Delete ${d.filename} and its embeddings?`) && act(() => api.deleteDocument(d.id), "Deleted")()}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Page() { return <AppShell><Knowledge /></AppShell>; }
