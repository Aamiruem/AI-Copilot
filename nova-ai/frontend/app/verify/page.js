"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import AuthCard from "@/components/AuthCard";
import { api } from "@/services/api";

function Verify() {
  const token = useSearchParams().get("token");
  const [state, setState] = useState("Verifying…");
  useEffect(() => {
    if (!token) { setState("Missing verification token."); return; }
    api.verify(token).then(() => setState("Your email is verified.")).catch((e) => setState(e.message));
  }, [token]);
  return <p className="text-center text-sm">{state}</p>;
}

export default function VerifyPage() {
  return (
    <AuthCard title="Email verification">
      <Suspense><Verify /></Suspense>
      <Link href="/" className="mt-4 block text-center text-sm text-brand-500 hover:underline">Go to Nova</Link>
    </AuthCard>
  );
}
