import {
  createSignal,
  createMemo,
  createEffect,
  For,
  Show,
  onMount,
  onCleanup,
} from "solid-js";
import { logout, fetchMessages, markChatAsRead, fetchChats } from "./api";
import {
  chats,
  setChats,
  currentChatId,
  setCurrentChatId,
  stats,
  view,
  setView,
  setAuthenticated,
  setMessages,
  messages,
  setJumpToQuery,
  searchQuery,
  setSearchQuery,
  searchResults,
  setSearchResults,
  messageCache,
  prefetchInProgress,
  setIsFetchingMessages,
  showOnlyDeleted,
  setHasMoreMessages,
  hasNewerMessages,
  setHasNewerMessages,
  setIsLoadingOlder,
  setIsLoadingNewer,
} from "./store";
import {
  avatarBgColor,
  getInitials,
  formatRelativeDate,
  truncate,
  profilePicUrl,
  getDisplayName,
} from "./utils";
import type { Chat } from "./types";
import { SettingsIcon, LogoutIcon, SearchIcon, SunColoredIcon, MoonColoredIcon } from "./components/Icons";
import { theme, setTheme } from "./store";

export default function Sidebar() {
  const [isMobile, setIsMobile] = createSignal(window.innerWidth <= 768);

  onMount(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    onCleanup(() => mq.removeEventListener("change", handler));
  });

  const sidebarHidden = () => {
    if (!isMobile()) return false;
    if (view() === "settings") return true;
    return !!currentChatId() && view() === "chats";
  };

  let searchTimeout: any;
  createEffect(() => {
    const q = searchQuery().trim();
    clearTimeout(searchTimeout);

    if (q.length >= 2) {
      searchTimeout = setTimeout(async () => {
        const results = await fetchChats(q, true);
        setSearchResults(results ?? []);
      }, 400);
    } else {
      setSearchResults(null);
    }
  });

  const filteredChats = createMemo(() => {
    const results = searchResults();
    if (results !== null) return results;
    return chats();
  });

  const isSearchActive = () => searchQuery().trim().length >= 2;

  async function prefetchChat(chatId: string) {
    if (messageCache.has(chatId) || prefetchInProgress.has(chatId)) return;
    prefetchInProgress.add(chatId);
    try {
      const res = await fetchMessages(chatId, { limit: 100, silent: true });
      if (res) messageCache.set(chatId, { messages: res.messages, hasMore: res.hasMore });
    } catch { /* ignored */ }
    finally { prefetchInProgress.delete(chatId); }
  }

  async function openChat(chatId: string) {
    const q = searchQuery().trim();
    setJumpToQuery(q.length >= 2 ? q : null);

    const activeFilter = showOnlyDeleted() ? "deleted" : "all";
    setHasNewerMessages(false);
    setIsLoadingOlder(false);
    setIsLoadingNewer(false);

    // Instant switch if we have cached data for unfiltered latest view
    const cached = activeFilter === "all" ? messageCache.get(chatId) : undefined;
    if (cached) {
      setMessages(cached.messages);
      setHasMoreMessages(cached.hasMore);
      setIsFetchingMessages(false);
    } else {
      setMessages([]);
      setHasMoreMessages(false);
      setIsFetchingMessages(true);
    }

    setCurrentChatId(chatId);
    setView("chats");

    const chatList = chats();
    const chatToUpdate = chatList.find((c) => c.chat_id === chatId);
    if (chatToUpdate && chatToUpdate.deleted_count > 0) {
      setChats(
        chatList.map((c) =>
          c.chat_id === chatId ? { ...c, deleted_count: 0 } : c,
        ),
      );
      markChatAsRead(chatId).catch(() => {});
    }

    try {
      const res = await fetchMessages(chatId, { limit: 100, filter: activeFilter });
      if (res) {
        if (activeFilter === "all") {
          messageCache.set(chatId, { messages: res.messages, hasMore: res.hasMore });
        }
        const currentFilter = showOnlyDeleted() ? "deleted" : "all";
        if (currentChatId() === chatId && !hasNewerMessages() && currentFilter === activeFilter) {
          const currentMsgs = messages();
          const hasChanged =
            currentMsgs.length !== res.messages.length ||
            (res.messages.length > 0 &&
              currentMsgs.length > 0 &&
              res.messages[res.messages.length - 1].message_id !==
                currentMsgs[currentMsgs.length - 1].message_id);

          if (hasChanged || currentMsgs.length === 0) {
            setMessages(res.messages);
            setHasMoreMessages(res.hasMore);
          }
        }
      }
    } catch {
      /* handled */
    } finally {
      if (currentChatId() === chatId) {
        setIsFetchingMessages(false);
      }
    }
  }

  async function handleLogout() {
    await logout();
    setAuthenticated(false);
  }

  function toggleTheme() {
    setTheme(theme() === "dark" ? "light" : "dark");
  }

  return (
    <aside
      class="flex flex-col bg-surface border border-border min-h-0 h-full rounded-lg z-10 overflow-hidden transition-all duration-300  max-md:m-0 max-md:h-dvh max-md:border-none max-md:rounded-none"
      classList={{ "max-md:hidden": sidebarHidden() }}
    >
      <header class="flex items-center justify-between p-4 min-h-16 border-b border-border bg-surface-raised/30">
        <div class="flex items-center gap-3 text-subheading text-text-display">
          <div
            class="grid grid-cols-2 gap-[2px] mt-0.5"
            title={stats().connected ? "System Online" : "System Offline"}
          >
            <span class="w-1.25 h-1.25 rounded-[1px] transition-colors duration-300" classList={{ "bg-text-primary": stats().connected, "bg-border-visible": !stats().connected }} />
            <span class="w-1.25 h-1.25 rounded-[1px] transition-colors duration-300 delay-75" classList={{ "bg-text-primary": stats().connected, "bg-border-visible": !stats().connected }} />
            <span class="w-1.25 h-1.25 rounded-[1px] transition-colors duration-300 delay-150" classList={{ "bg-text-primary": stats().connected, "bg-border-visible": !stats().connected }} />
            <span class="w-1.25 h-1.25 rounded-[1px] transition-colors duration-300 delay-200" classList={{ "bg-accent animate-pulse-slow": stats().connected, "bg-border-visible": !stats().connected }} />
          </div>
          RECALL
        </div>
        <nav class="flex gap-1" aria-label="Sidebar actions">
          <button
            class="flex items-center justify-center w-8 h-8 rounded-full text-text-secondary hover:bg-border-visible hover:text-text-primary transition-all active:tick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onClick={toggleTheme}
            title={theme() === "dark" ? "Light Mode" : "Dark Mode"}
            aria-label={theme() === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            <Show when={theme() === "dark"} fallback={<MoonColoredIcon size={16} />}>
              <SunColoredIcon size={16} />
            </Show>
          </button>
          <button
            class="flex items-center justify-center w-8 h-8 rounded-full text-text-secondary hover:bg-border-visible hover:text-text-primary transition-all active:tick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            classList={{ "text-accent bg-accent-subtle": view() === "settings" }}
            onClick={() =>
              setView(view() === "settings" ? "chats" : "settings")
            }
            title="Settings"
            aria-label="Settings"
          >
            <SettingsIcon size={16} />
          </button>
          <button
            class="flex items-center justify-center w-8 h-8 rounded-full text-text-secondary hover:bg-accent hover:text-white transition-all active:tick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onClick={() => handleLogout()}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogoutIcon size={16} />
          </button>
        </nav>
      </header>


      <div class="p-4">
        <div class="relative flex items-center">
          <SearchIcon
            size={14}
            class="absolute left-3 text-text-secondary pointer-events-none"
          />
          <input
            type="text"
            placeholder="SEARCH_CHATS..."
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            spellcheck={false}
            aria-label="Search chats"
            class="w-full p-[8px_12px_8px_32px] bg-surface-raised border border-border rounded-lg text-text-primary text-caption outline-none transition-all focus:border-border-visible placeholder:text-text-disabled"
          />
        </div>
      </div>


      <div class="flex-1 overflow-y-auto scrollbar-thin">
        <Show
          when={filteredChats().length > 0}
          fallback={
            <div class="flex flex-col items-center justify-center p-12 text-center h-full gap-4">
              <Show when={isSearchActive()} fallback={<span class="text-label">NO CHATS AVAILABLE</span>}>
                <span class="text-label">NO RESULTS FOR</span>
                <span class="text-metadata bg-surface-raised px-2 py-1 rounded-lg truncate max-w-40">"{searchQuery().trim()}"</span>
                <button
                  class="mt-2 text-label text-accent hover:underline"
                  onClick={() => setSearchQuery("")}
                >
                  CLEAR SEARCH
                </button>
              </Show>
            </div>
          }
        >

          <For each={filteredChats()}>
            {(chat) => (
              <ChatRow
                chat={chat}
                active={currentChatId() === chat.chat_id}
                onClick={() => openChat(chat.chat_id)}
                onMouseEnter={() => prefetchChat(chat.chat_id)}
              />
            )}
          </For>
        </Show>
      </div>
    </aside>
  );
}

function ChatRow(props: { 
  chat: Chat; 
  active: boolean; 
  onClick: () => void;
  onMouseEnter: () => void;
}) {
  const displayName = () => getDisplayName(props.chat);
  const color = () => avatarBgColor(displayName());
  const initials = () => getInitials(displayName());
  const time = () =>
    props.chat.last_message_at
      ? formatRelativeDate(new Date(props.chat.last_message_at))
      : "";

  const dpUrl = () => profilePicUrl(props.chat.profile_pic);

  return (
    <button
      class="flex items-center p-3 m-[2px_12px] gap-3 cursor-pointer transition-all border-none rounded-lg bg-transparent text-inherit w-[calc(100%-24px)] text-left relative outline-none hover:bg-surface-raised active:tick group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      classList={{ "bg-surface-raised": props.active }}
      onClick={() => props.onClick()}
      onMouseEnter={() => props.onMouseEnter()}
      aria-current={props.active ? "true" : "false"}
    >
      {props.active && (
        <div class="absolute left-0 top-3 bottom-3 w-0.5 bg-accent" />
      )}
      <div
        class="w-10 h-10 min-w-10 rounded-lg flex items-center justify-center text-[12px] font-mono text-white uppercase overflow-hidden"
        style={{ background: color(), opacity: 0.8 }}
      >
        <Show when={dpUrl()} fallback={initials()}>
          <img
            class="w-full h-full object-cover"
            src={dpUrl()!}
            alt=""
            loading="lazy"
          />
        </Show>
      </div>
      <div class="flex-1 min-w-0">
        <div class="text-body-sm font-medium whitespace-nowrap overflow-hidden text-ellipsis text-text-primary">
          {displayName()}
        </div>
        <div class="text-metadata whitespace-nowrap overflow-hidden text-ellipsis mt-0.5">
          {truncate(props.chat.last_message_preview || "", 40)}
        </div>
      </div>
      <div class="flex flex-col items-end gap-1 shrink-0">
        <span class="text-metadata opacity-60 tabular-nums uppercase">
          {time()}
        </span>
        <Show when={props.chat.deleted_count > 0}>
          <span class="tag tag-accent px-1.5 py-0.5 tabular-nums min-h-0 h-5 min-w-5">
            {props.chat.deleted_count}
          </span>
        </Show>
      </div>
    </button>

  );
}
