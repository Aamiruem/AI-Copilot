"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import AuthCard from "@/components/AuthCard";
import { api } from "@/services/api";
import { useAuth } from "@/stores/auth";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ email: "", password: "", name: "" });
  const [loading, setLoading] = useState(false);
  const field = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) });

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const t = mode === "login" ? await api.login(form.email, form.password) : await api.register(form.email, form.password, form.name);
      useAuth.getState().setTokens(t.access_token, t.refresh_token);
      if (mode === "register") toast.success("Account created. Check your email to verify it.");
      router.replace("/");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCard title={mode === "login" ? "Welcome back" : "Create your account"} subtitle="Nova AI — chat, documents and agents">
      <form onSubmit={submit} className="flex flex-col gap-3">
        {mode === "register" && <input className="input" placeholder="Full name" autoComplete="name" {...field("name")} />}
        <input className="input" type="email" required placeholder="Email" autoComplete="email" {...field("email")} />
        <input className="input" type="password" required minLength={8} placeholder="Password (8+ characters)"
          autoComplete={mode === "login" ? "current-password" : "new-password"} {...field("password")} />
        <button className="btn-primary mt-1 w-full py-2.5" disabled={loading}>
          {loading && <Loader2 size={16} className="animate-spin" />} {mode === "login" ? "Sign in" : "Create account"}
        </button>
      </form>
      <div className="mt-4 flex items-center justify-between text-sm">
        <button className="text-brand-500 hover:underline" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "Create an account" : "I have an account"}
        </button>
        {mode === "login" && <Link href="/forgot" className="text-slate-500 hover:underline">Forgot password?</Link>}
      </div>
    </AuthCard>
  );
}
