import { Sparkles } from "lucide-react";

export default function AuthCard({ title, subtitle, children }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="glass w-full max-w-sm rounded-3xl p-7 shadow-2xl shadow-black/10">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-sky-400 text-white"><Sparkles size={20} /></div>
          <h1 className="text-xl font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}
