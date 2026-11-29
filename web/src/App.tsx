import { createEffect, onMount, onCleanup, Show } from "solid-js";
import { Toaster } from "solid-toast";
import {
  verifyAuth,
  fetchStats,
  fetchChats,
  fetchMessages,
  createWs,
} from "./api";
import {
  authenticated,
  setAuthenticated,
  setChats,
  setStats,
  currentChatId,
  setMessages,
  messageCache,
  hasNewerMessages,
  setHasMoreMessages,
  showOnlyDeleted,
} from "./store";
import { notify } from "./notify";
import type { Message, Chat } from "./types";
import Login from "./Login";
import Dashboard from "./Dashboard";

export default function App() {
  let bootstrapped = false;
  let lastRefresh = 0;
  const REFRESH_COOLDOWN = 15_000;

  onMount(async () => {
    const ok = await verifyAuth();
    setAuthenticated(ok);
  });

  function bootstrap() {
    if (bootstrapped) return;
    bootstrapped = true;
    silentRefresh();
    connectWs();
    startFocusRefresh();
  }

  function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
    const map = new Map<string, Message>();
    for (const m of existing) map.set(m.message_id, m);
    for (const m of incoming) map.set(m.message_id, m);
    return Array.from(map.values()).sort(
      (a, b) => a.timestamp - b.timestamp || a.message_id.localeCompare(b.message_id),
    );
  }

  async function silentRefresh() {
    const now = Date.now();
    if (now - lastRefresh < REFRESH_COOLDOWN) return;
    lastRefresh = now;

    const [c, s] = await Promise.all([fetchChats(undefined, true), fetchStats(true)]);
    if (c) setChats(c);
    if (s) setStats(s);

    const chatId = currentChatId();
    if (chatId && !hasNewerMessages() && !showOnlyDeleted()) {
      const res = await fetchMessages(chatId, { limit: 100, silent: true });
      if (res) {
        messageCache.set(chatId, { messages: res.messages, hasMore: res.hasMore });
        if (currentChatId() === chatId && !hasNewerMessages() && !showOnlyDeleted()) {
          setMessages((prev) => {
            if (prev.length === 0) {
              setHasMoreMessages(res.hasMore);
              return res.messages;
            }
            return mergeMessages(prev, res.messages);
          });
        }
      }
    }
  }

  function startFocusRefresh() {
    const onVisible = () => {
      if (document.visibilityState === "visible" && authenticated() === true) {
        silentRefresh();
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisible);
    });
  }

  function connectWs() {
    createWs((event, data) => {
      if (event === "status") {
        const d = data as { connected: boolean; authenticated?: boolean };
        setStats((s) => ({
          ...s,
          connected: d.connected,
          authenticated: d.authenticated ?? d.connected,
        }));
      }

      if (event === "new_message") {
        const msg = data as any;
        const chatId = msg.chat_id;
        const chatName = msg.chat_name;
        const isGroup = msg.is_group === 1;
        const senderName = msg.sender_name;
        const profilePic = msg.profile_pic || null;

        setChats((prev) => {
          const idx = prev.findIndex((c) => c.chat_id === chatId);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = {
              ...updated[idx],
              name: chatName || updated[idx].name,
              last_message_preview: (msg.body as string) || `MEDIA_${msg.type?.toUpperCase() || 'CONTENT'}`,
              last_message_sender: senderName,
              last_message_at: new Date().toISOString(),
              total_messages: updated[idx].total_messages + 1,
              profile_pic: profilePic || updated[idx].profile_pic,
            };
            return updated;
          }
          return [
            {
              chat_id: chatId,
              name: chatName,
              is_group: isGroup ? 1 : 0,
              last_message_at: new Date().toISOString(),
              last_message_preview: (msg.body as string) || `MEDIA_${msg.type?.toUpperCase() || 'CONTENT'}`,
              last_message_sender: senderName,
              deleted_count: 0,
              total_deleted_count: 0,
              total_messages: 1,
              profile_pic: profilePic,
              lid: null,
            } as Chat,
            ...prev,
          ];
        });

        const normalized: Message = {
          ...msg,
          is_from_me: msg.is_from_me ? 1 : 0,
          is_deleted: 0,
          deleted_at: null,
          is_view_once: msg.is_view_once ? 1 : 0,
          reactions: [],
          edits: [],
        };

        const cached = messageCache.get(chatId);
        if (cached && !cached.messages.some((m) => m.message_id === normalized.message_id)) {
          messageCache.set(chatId, {
            ...cached,
            messages: [...cached.messages, normalized],
          });
        }

        if (currentChatId() === chatId && !hasNewerMessages() && !showOnlyDeleted()) {
          setMessages((m) =>
            m.some((x) => x.message_id === normalized.message_id) ? m : [...m, normalized],
          );
        }
      }

      if (event === "message_deleted") {
        const msg = data as Message & { chatName: string; isGroup: number };

        notify.deleted(
          msg.sender_name || "UNKNOWN",
          msg.body ? msg.body.slice(0, 80) : "MEDIA_CONTENT",
        );

        const cached = messageCache.get(msg.chat_id);
        if (cached) {
          messageCache.set(msg.chat_id, {
            ...cached,
            messages: cached.messages.map((m) =>
              m.message_id === msg.message_id
                ? { ...m, is_deleted: 1, deleted_at: msg.deleted_at }
                : m,
            ),
          });
        }

        if (currentChatId() === msg.chat_id) {
          setMessages((prev) => {
            const exists = prev.some((m) => m.message_id === msg.message_id);
            if (exists) {
              return prev.map((m) =>
                m.message_id === msg.message_id
                  ? { ...m, is_deleted: 1, deleted_at: msg.deleted_at }
                  : m,
              );
            }
            if (showOnlyDeleted() && !hasNewerMessages()) {
              return mergeMessages(prev, [
                {
                  ...msg,
                  is_deleted: 1,
                  reactions: msg.reactions || [],
                  edits: msg.edits || [],
                },
              ]);
            }
            return prev;
          });
        }

        setChats((prev) => {
          const idx = prev.findIndex((c) => c.chat_id === msg.chat_id);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = {
              ...updated[idx],
              deleted_count: updated[idx].deleted_count + 1,
              total_deleted_count: (updated[idx].total_deleted_count || 0) + 1,
            };
            return updated;
          }
          return [
            {
              chat_id: msg.chat_id,
              name: msg.chatName || msg.sender_name || msg.chat_id,
              is_group: msg.isGroup || 0,
              last_message_at: new Date().toISOString(),
              last_message_preview: msg.body || "DELETED_MESSAGE",
              last_message_sender: msg.sender_name || null,
              deleted_count: 1,
              total_deleted_count: 1,
              total_messages: 1,
              profile_pic: null,
              lid: null,
            } as Chat,
            ...prev,
          ];
        });

        setStats((s) => ({
          ...s,
          deletedMessages: s.deletedMessages + 1,
        }));
      }

      if (event === "message_reaction") {
        const r = data as {
          chat_id: string;
          message_id: string;
          sender_id: string;
          sender_name: string;
          emoji: string;
        };
        if (currentChatId() === r.chat_id) {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.message_id !== r.message_id) return m;
              const existing = (m.reactions || []).filter(
                (rx) => rx.sender_id !== r.sender_id,
              );
              if (r.emoji) {
                existing.push({
                  sender_id: r.sender_id,
                  sender_name: r.sender_name,
                  emoji: r.emoji,
                });
              }
              return { ...m, reactions: existing };
            }),
          );
        }
      }

      if (event === "message_edited") {
        const edit = data as {
          message_id: string;
          chat_id: string;
          body: string;
          old_body: string;
          updated_at: string;
        };
        if (currentChatId() === edit.chat_id) {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.message_id !== edit.message_id) return m;
              const newEdits = [...(m.edits || [])];
              if (edit.old_body) {
                newEdits.push({
                  old_body: edit.old_body,
                  new_body: edit.body,
                  edited_at: edit.updated_at,
                });
              }
              return { ...m, body: edit.body, edits: newEdits };
            }),
          );
        }

        setChats((prev) => {
          const idx = prev.findIndex((c) => c.chat_id === edit.chat_id);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = {
              ...updated[idx],
              last_message_preview: edit.body,
            };
            return updated;
          }
          return prev;
        });
      }

      if (event === "message_updated") {
        const update = data as {
          message_id: string;
          chat_id: string;
          has_media: number;
          media_path: string;
          media_type: string;
          type: string;
        };
        if (currentChatId() === update.chat_id) {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.message_id !== update.message_id) return m;
              return {
                ...m,
                has_media: update.has_media,
                media_path: update.media_path,
                media_type: update.media_type,
                type: update.type,
              };
            }),
          );
        }
      }

      if (event === "profile_pic_updated") {
        const update = data as { chat_id: string; profile_pic: string };
        setChats((prev) => {
          const idx = prev.findIndex((c) => c.chat_id === update.chat_id);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = { ...updated[idx], profile_pic: update.profile_pic };
            return updated;
          }
          return prev;
        });
      }
    });
  }

  createEffect(() => {
    if (authenticated() === true) {
      bootstrap();
    }
  });

  return (
    <>
      <Show
        when={authenticated() !== null}
        fallback={
          <div class="flex flex-col items-center justify-center min-h-dvh gap-6 animate-entrance bg-bg dot-grid">
            <div class="flex gap-2">
              <div class="w-2 h-2 rounded-lg bg-text-primary animate-pulse" />
              <div class="w-2 h-2 rounded-lg bg-text-primary animate-pulse [animation-delay:0.2s]" />
              <div class="w-2 h-2 rounded-lg bg-text-primary animate-pulse [animation-delay:0.4s]" />
            </div>
            <span class="text-label">CONNECTING_TO_SYSTEM...</span>
          </div>
        }
      >
        <Show when={authenticated()} fallback={<Login />}>
          <Dashboard />
        </Show>
      </Show>
      <Toaster
        position={window.innerWidth <= 768 ? "bottom-center" : "top-right"}
        gutter={8}
        containerStyle={{
          "z-index": "2100",
          ...(window.innerWidth <= 768
            ? { "padding-bottom": "env(safe-area-inset-bottom, 12px)", "padding-left": "8px", "padding-right": "8px" }
            : { "padding": "12px" }),
        }}
        toastOptions={{
          style: {
            "box-shadow": "none",
            border: "none",
            background: "none",
            padding: "0",
          },
          duration: 4000,
        }}
      />
    </>
  );
}
