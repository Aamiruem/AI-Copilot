"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import AuthCard from "@/components/AuthCard";
import { api } from "@/services/api";

function ResetForm() {
  const token = useSearchParams().get("token") || "";
  const router = useRouter();
  const [password, setPassword] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.reset(token, password);
      toast.success("Password updated. Please sign in.");
      router.replace("/login");
    } catch (err) { toast.error(err.message); }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <input className="input" type="password" required minLength={8} placeholder="New password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <button className="btn-primary w-full py-2.5" disabled={!token}>Update password</button>
    </form>
  );
}

export default function ResetPage() {
  return <AuthCard title="Choose a new password"><Suspense><ResetForm /></Suspense></AuthCard>;
}
