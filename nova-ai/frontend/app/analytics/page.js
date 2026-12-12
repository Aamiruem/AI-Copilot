"use client";
import { useQuery } from "@tanstack/react-query";
import AppShell from "@/components/AppShell";
import PageHeader from "@/components/PageHeader";
import { api } from "@/services/api";
import { useAuth } from "@/stores/auth";

function Stat({ label, value }) {
  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-xs uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value ?? "—"}</p>
    </div>
  );
}

function Breakdown({ title, data }) {
  const entries = Object.entries(data || {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map((e) => e[1]));
  return (
    <div className="glass rounded-2xl p-4">
      <p className="mb-3 text-sm font-medium">{title}</p>
      {!entries.length && <p className="text-sm text-slate-400">No data yet</p>}
      {entries.map(([k, v]) => (
        <div key={k} className="mb-2">
          <div className="flex justify-between text-xs"><span>{k}</span><span className="tabular-nums text-slate-400">{v}</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-black/5 dark:bg-white/10">
            <div className="h-1.5 rounded-full bg-gradient-to-r from-brand-500 to-sky-400" style={{ width: `${(v / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Panel({ data }) {
  const n = (x) => (x ?? 0).toLocaleString();
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Conversations" value={n(data.conversations)} />
        <Stat label="Messages" value={n(data.messages)} />
        <Stat label="Documents" value={n(data.documents)} />
        <Stat label="AI responses" value={n(data.responses)} />
        <Stat label="Prompt tokens" value={n(data.prompt_tokens)} />
        <Stat label="Completion tokens" value={n(data.completion_tokens)} />
        <Stat label="Avg latency" value={`${((data.avg_latency_ms || 0) / 1000).toFixed(2)}s`} />
        <Stat label="Avg chunks retrieved" value={data.avg_chunks_retrieved} />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Breakdown title="Responses by agent" data={data.by_agent} />
        <Breakdown title="Responses by model" data={data.by_model} />
      </div>
    </>
  );
}

function Analytics() {
  const isAdmin = useAuth((s) => s.user?.role === "admin");
  const mine = useQuery({ queryKey: ["analytics"], queryFn: api.analytics });
  const admin = useQuery({ queryKey: ["admin-stats"], queryFn: api.adminStats, enabled: isAdmin });
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
        <PageHeader title="Usage Analytics" subtitle="Your activity, token usage and retrieval statistics." />
        {mine.isLoading ? <p className="text-slate-400">Loading…</p> : mine.error ? <p className="text-red-500">{mine.error.message}</p> : <Panel data={mine.data} />}
        {isAdmin && admin.data && (
          <div className="mt-10">
            <PageHeader title="Admin — whole platform" subtitle={`${admin.data.users} registered users`} />
            <Panel data={admin.data} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function Page() { return <AppShell><Analytics /></AppShell>; }
