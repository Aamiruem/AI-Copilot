"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import AppShell from "@/components/AppShell";
import PageHeader from "@/components/PageHeader";
import { api } from "@/services/api";
import { useAuth, useSettings } from "@/stores/auth";

function Section({ title, children }) {
  return (
    <section className="glass mb-4 rounded-2xl p-5">
      <h2 className="mb-4 text-sm font-semibold">{title}</h2>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Settings() {
  const { user, setUser } = useAuth();
  const s = useSettings();
  const [name, setName] = useState(user?.full_name || "");
  useEffect(() => setName(user?.full_name || ""), [user]);
  const { data: models } = useQuery({ queryKey: ["models"], queryFn: api.models });

  const saveProfile = async () => {
    try { setUser(await api.updateMe({ full_name: name })); toast.success("Profile saved"); } catch (e) { toast.error(e.message); }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-4 py-6 md:px-8">
        <PageHeader title="Settings" />
        <Section title="Profile">
          <label className="text-sm">Full name<input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <p className="text-sm text-slate-500">{user?.email} · {user?.role} · {user?.is_verified ? "verified" : "email not verified"}</p>
          <button className="btn-primary self-start" onClick={saveProfile}>Save profile</button>
        </Section>
        <Section title="Model">
          <label className="text-sm">AI model
            <select className="input mt-1" value={s.model || ""} onChange={(e) => s.set({ model: e.target.value || null })}>
              <option value="">Default ({models?.default || "…"})</option>
              {models?.available?.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="text-sm">Temperature: <span className="tabular-nums">{s.temperature.toFixed(1)}</span>
            <input type="range" min="0" max="1.5" step="0.1" value={s.temperature} onChange={(e) => s.set({ temperature: +e.target.value })} className="mt-2 w-full accent-brand-500" />
          </label>
        </Section>
        <Section title="Preferences">
          <label className="flex items-center justify-between text-sm">Theme
            <select className="input w-40" value={s.theme} onChange={(e) => s.set({ theme: e.target.value })}>
              <option value="dark">Dark</option><option value="light">Light</option>
            </select>
          </label>
          <label className="flex items-center justify-between text-sm">Use knowledge base in chat
            <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={s.useKnowledgeBase} onChange={(e) => s.set({ useKnowledgeBase: e.target.checked })} />
          </label>
          <label className="flex items-center justify-between text-sm">Read replies aloud
            <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={s.speakReplies} onChange={(e) => s.set({ speakReplies: e.target.checked })} />
          </label>
        </Section>
      </div>
    </div>
  );
}

export default function Page() { return <AppShell><Settings /></AppShell>; }
