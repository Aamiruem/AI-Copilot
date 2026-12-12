"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  BarChart3, Check, Database, LogOut, Menu, MessageSquare, Moon, Pencil, Plus, Search, Settings, Sparkles,
  Sun, Trash2, X,
} from "lucide-react";
import { toast } from "sonner";
import clsx from "clsx";
import { api, request } from "@/services/api";
import { useAuth, useSettings } from "@/stores/auth";
import { useChat } from "@/stores/chat";
import { useRequireAuth } from "@/hooks/useRequireAuth";

const NAV = [
  { href: "/", label: "Chat", icon: MessageSquare },
  { href: "/knowledge", label: "Knowledge Base", icon: Database },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings },
];

function ConversationItem({ c, active, onOpen }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(c.title);
  const save = async () => {
    setEditing(false);
    if (title.trim() && title !== c.title) {
      await api.renameConversation(c.id, title.trim()).catch((e) => toast.error(e.message));
      qc.invalidateQueries({ queryKey: ["conversations"] });
    }
  };
  const remove = async () => {
    if (!confirm(`Delete "${c.title}"?`)) return;
    await api.deleteConversation(c.id).catch((e) => toast.error(e.message));
    if (active) useChat.getState().newChat();
    qc.invalidateQueries({ queryKey: ["conversations"] });
  };
  return (
    <div className={clsx("group flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm",
      active ? "bg-brand-500/15 text-brand-600 dark:text-brand-400" : "hover:bg-black/5 dark:hover:bg-white/5")}>
      {editing ? (
        <>
          <input autoFocus className="input !py-1" value={title} onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()} onBlur={save} />
          <button className="icon-btn" onMouseDown={save} aria-label="Save"><Check size={14} /></button>
        </>
      ) : (
        <>
          <button className="flex-1 truncate text-left" onClick={() => onOpen(c.id)}>{c.title}</button>
          <button className="icon-btn hidden group-hover:inline-flex !h-6 !w-6" onClick={() => setEditing(true)} aria-label="Rename"><Pencil size={13} /></button>
          <button className="icon-btn hidden group-hover:inline-flex !h-6 !w-6" onClick={remove} aria-label="Delete"><Trash2 size={13} /></button>
        </>
      )}
    </div>
  );
}

function Sidebar({ onNavigate }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const { user, logout, refreshToken } = useAuth();
  const { theme, set } = useSettings();
  const conversationId = useChat((s) => s.conversationId);
  const { data: convs = [], isLoading } = useQuery({ queryKey: ["conversations", q], queryFn: () => api.conversations(q) });

  const openConv = (id) => {
    useChat.getState().open(id);
    if (pathname !== "/") router.push("/");
    onNavigate?.();
  };
  const signOut = async () => {
    await request("/auth/logout",{ method: "POST", body: { refresh_token: refreshToken } }).catch(() => {});
    logout();
    router.replace("/login");
  };

  return (
    <aside className="glass flex h-full w-72 flex-col gap-3 p-3">
      <div className="flex items-center gap-2 px-2 pt-1">
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-sky-400 text-white"><Sparkles size={16} /></div>
        <span className="text-lg font-semibold tracking-tight">Nova AI</span>
      </div>
      <button className="btn-primary w-full" onClick={() => { useChat.getState().newChat(); router.push("/"); onNavigate?.(); }}>
        <Plus size={16} /> New chat
      </button>
      <nav className="flex flex-col gap-0.5">
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} onClick={onNavigate}
            className={clsx("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition",
              pathname === href ? "bg-black/5 font-medium dark:bg-white/10" : "text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/5")}>
            <Icon size={16} /> {label}
          </Link>
        ))}
      </nav>
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input className="input !py-2 pl-8" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="-mx-1 flex-1 overflow-y-auto px-1">
        <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-slate-400">History</p>
        {isLoading && <p className="px-2 text-sm text-slate-400">Loading…</p>}
        {!isLoading && convs.length === 0 && <p className="px-2 text-sm text-slate-400">{q ? "No matches" : "No chats yet"}</p>}
        {convs.map((c) => <ConversationItem key={c.id} c={c} active={c.id === conversationId} onOpen={openConv} />)}
      </div>
      <div className="flex items-center gap-2 border-t border-black/5 pt-3 dark:border-white/10">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-500/20 text-sm font-semibold text-brand-600 dark:text-brand-400">
          {(user?.full_name || user?.email || "?")[0].toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{user?.full_name || "Account"}</p>
          <p className="truncate text-xs text-slate-400">{user?.email}</p>
        </div>
        <button className="icon-btn" onClick={() => set({ theme: theme === "dark" ? "light" : "dark" })} aria-label="Toggle theme">
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="icon-btn" onClick={signOut} aria-label="Sign out"><LogOut size={16} /></button>
      </div>
    </aside>
  );
}

export default function AppShell({ children }) {
  const authed = useRequireAuth();
  const [open, setOpen] = useState(false);
  if (!authed) return <div className="flex h-dvh items-center justify-center text-slate-400">Loading…</div>;
  return (
    <div className="flex h-dvh overflow-hidden">
      <div className="hidden md:block"><Sidebar /></div>
      <AnimatePresence>
        {open && (
          <>
            <motion.div className="fixed inset-0 z-30 bg-black/40 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
            <motion.div className="fixed inset-y-0 left-0 z-40 md:hidden" initial={{ x: -300 }} animate={{ x: 0 }} exit={{ x: -300 }} transition={{ type: "spring", damping: 30, stiffness: 300 }}>
              <Sidebar onNavigate={() => setOpen(false)} />
            </motion.div>
          </>
        )}
      </AnimatePresence>
      <main className="relative flex min-w-0 flex-1 flex-col">
        <button className="icon-btn absolute left-3 top-3 z-20 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
          {open ? <X size={18} /> : <Menu size={18} />}
        </button>
        {children}
      </main>
    </div>
  );
}
