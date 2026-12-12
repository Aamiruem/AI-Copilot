import { create } from "zustand";
import { persist } from "zustand/middleware";

export const useAuth = create(
  persist(
    (set) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
      setUser: (user) => set({ user }),
      logout: () => set({ accessToken: null, refreshToken: null, user: null }),
    }),
    { name: "nova-auth" }
  )
);

export const useSettings = create(
  persist(
    (set) => ({
      theme: "dark",
      model: null,
      temperature: 0.3,
      useKnowledgeBase: true,
      speakReplies: false,
      set: (patch) => set(patch),
    }),
    { name: "nova-settings" }
  )
);
