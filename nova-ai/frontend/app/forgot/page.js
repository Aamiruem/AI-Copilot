"use client";
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import AuthCard from "@/components/AuthCard";
import { api } from "@/services/api";

export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    try { await api.forgot(email); setSent(true); } catch (err) { toast.error(err.message); }
  };
  return (
    <AuthCard title="Reset your password" subtitle={sent ? "If that email exists, a reset link is on its way." : "We'll email you a reset link."}>
      {!sent && (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <input className="input" type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn-primary w-full py-2.5">Send reset link</button>
        </form>
      )}
      <Link href="/login" className="mt-4 block text-center text-sm text-brand-500 hover:underline">Back to sign in</Link>
    </AuthCard>
  );
}
