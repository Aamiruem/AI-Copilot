"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/stores/auth";
import { api } from "@/services/api";

// Waits for the persisted store to hydrate, redirects to /login if signed out, loads the profile.
export function useRequireAuth() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const token = useAuth((s) => s.accessToken);
  useEffect(() => {
    const done = () => {
      if (!useAuth.getState().accessToken) router.replace("/login");
      else setReady(true);
    };
    if (useAuth.persist.hasHydrated()) done();
    else return useAuth.persist.onFinishHydration(done);
  }, [router]);
  useEffect(() => {
    if (ready && token) api.me().then(useAuth.getState().setUser).catch(() => {});
    if (ready && !token) router.replace("/login");
  }, [ready, token, router]);
  return ready && !!token;
}
