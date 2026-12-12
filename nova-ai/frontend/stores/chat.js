// Chat state + actions: send (streaming), stop, regenerate, edit & resend.
import { create } from "zustand";
import { api, streamChat } from "@/services/api";
import { useSettings } from "@/stores/auth";

let controller = null;
const tempId = () => `tmp-${Math.random().toString(36).slice(2)}`;

export const useChat = create((set, get) => ({
  conversationId: null,
  messages: [],
  streaming: false,
  agent: null,
  error: null,
  onConversationChange: null, // set by the page to refresh the sidebar

  newChat: () => {
    get().stop();
    set({ conversationId: null, messages: [], agent: null, error: null });
  },

  open: async (id) => {
    get().stop();
    set({ conversationId: id, messages: [], error: null });
    try {
      const conv = await api.conversation(id);
      set({ messages: conv.messages });
    } catch (e) {
      set({ error: e.message });
    }
  },

  stop: () => {
    controller?.abort();
    controller = null;
  },

  send: async (text, { replaceFrom } = {}) => {
    if (!text.trim() || get().streaming) return;
    const { model, temperature, useKnowledgeBase } = useSettings.getState();
    let messages = get().messages;
    if (replaceFrom) {
      const i = messages.findIndex((m) => m.id === replaceFrom);
      if (i >= 0) messages = messages.slice(0, i);
    }
    const userMsg = { id: tempId(), role: "user", content: text };
    const botMsg = { id: tempId(), role: "assistant", content: "", citations: [], pending: true };
    set({ messages: [...messages, userMsg, botMsg], streaming: true, error: null });

    const patchBot = (patch) =>
      set((s) => ({ messages: s.messages.map((m) => (m.id === botMsg.id ? { ...m, ...patch(m) } : m)) }));

    controller = new AbortController();
    try {
      await streamChat(
        {
          message: text,
          conversation_id: get().conversationId,
          use_knowledge_base: useKnowledgeBase,
          model: model || undefined,
          temperature,
          replace_from_message_id: replaceFrom && !replaceFrom.startsWith("tmp-") ? replaceFrom : undefined,
        },
        {
          signal: controller.signal,
          onEvent: (event, data) => {
            if (event === "meta") {
              const isNew = !get().conversationId;
              set((s) => ({
                conversationId: data.conversation_id,
                agent: data.agent,
                messages: s.messages.map((m) => (m.id === userMsg.id ? { ...m, id: data.user_message_id } : m)),
              }));
              patchBot(() => ({ meta: { agent: data.agent } }));
              if (isNew) get().onConversationChange?.();
            } else if (event === "citations") patchBot(() => ({ citations: data }));
            else if (event === "token") patchBot((m) => ({ content: m.content + data.t }));
            else if (event === "done")
              patchBot((m) => ({ id: data.message_id, pending: false, meta: { ...m.meta, ...data } }));
            else if (event === "error") {
              set({ error: data.detail });
              patchBot(() => ({ pending: false, failed: true }));
            }
          },
        }
      );
    } catch (e) {
      if (e.name !== "AbortError") set({ error: e.message });
    } finally {
      controller = null;
      set((s) => ({
        streaming: false,
        messages: s.messages
          .map((m) => (m.id === botMsg.id ? { ...m, pending: false } : m))
          .filter((m) => !(m.id === botMsg.id && !m.content)),
      }));
      get().onConversationChange?.();
    }
  },

  regenerate: () => {
    const msgs = get().messages;
    const lastUser = [...msgs].reverse().find((m) => m.role === "user");
    if (lastUser) get().send(lastUser.content, { replaceFrom: lastUser.id });
  },
}));
