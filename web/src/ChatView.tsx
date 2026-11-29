import {
  createSignal,
  createMemo,
  createEffect,
  Show,
  onCleanup,
  onMount,
} from "solid-js";
import {
  currentChatId,
  setCurrentChatId,
  messages,
  setMessages,
  chats,
  showOnlyDeleted,
  setShowOnlyDeleted,
  setView,
  jumpToQuery,
  setJumpToQuery,
  searchQuery,
  isFetchingMessages,
  setIsFetchingMessages,
  hasMoreMessages,
  setHasMoreMessages,
  hasNewerMessages,
  setHasNewerMessages,
  isLoadingOlder,
  setIsLoadingOlder,
  isLoadingNewer,
  setIsLoadingNewer,
  messageCache,
} from "./store";
import { fetchMessages, searchChatMessages } from "./api";
import type { Message } from "./types";
import { MessageSquareIcon, SettingsIcon, XIcon, ArrowDownIcon, SearchIcon, ArrowUpIcon } from "./components/Icons";
import ChatHeader from "./components/chat/ChatHeader";
import MessageList, { formatDateForTimestamp } from "./components/chat/MessageList";
import MediaGallery from "./components/chat/MediaGallery";

export default function ChatView() {
  const [lightboxSrc, setLightboxSrc] = createSignal<string | null>(null);
  const [viewMode, setViewMode] = createSignal<"messages" | "media">("messages");
  const [showScrollBottom, setShowScrollBottom] = createSignal(false);
  const [stickyDate, setStickyDate] = createSignal<string | null>(null);
  const [searchMatchIds, setSearchMatchIds] = createSignal<string[]>([]);
  const [searchMatchIndex, setSearchMatchIndex] = createSignal(0);
  const [galleryMedia, setGalleryMedia] = createSignal<Message[]>([]);
  const [galleryHasMore, setGalleryHasMore] = createSignal(false);
  const [galleryLoading, setGalleryLoading] = createSignal(false);
  let containerRef: HTMLDivElement | undefined;
  let stickyRafId = 0;
  let filterSeq = 0;
  let jumpSeq = 0;
  let mediaSeq = 0;
  let searchSeq = 0;

  const chat = () => chats().find((c) => c.chat_id === currentChatId());

  function dedupeMergeSorted(existing: Message[], incoming: Message[]): Message[] {
    const map = new Map<string, Message>();
    for (const m of existing) map.set(m.message_id, m);
    for (const m of incoming) map.set(m.message_id, m);
    return Array.from(map.values()).sort(
      (a, b) => a.timestamp - b.timestamp || a.message_id.localeCompare(b.message_id),
    );
  }

  function mergeMediaGallery(existing: Message[], incomingDesc: Message[]): Message[] {
    const seen = new Set<string>();
    const out: Message[] = [];
    for (const m of [...existing, ...incomingDesc]) {
      if (!m.has_media || !m.media_path || m.type === "sticker") continue;
      if (seen.has(m.media_path)) continue;
      seen.add(m.media_path);
      out.push(m);
    }
    return out;
  }

  function scrollDomToMessage(messageId: string) {
    if (!containerRef) return false;
    const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(messageId) : messageId.replace(/"/g, '\\"');
    const el = containerRef.querySelector(`[data-msg-id="${escaped}"]`) as HTMLElement | null;
    if (!el) return false;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("msg-highlight");
    setTimeout(() => el.classList.remove("msg-highlight"), 1500);
    return true;
  }

  async function jumpToMessage(messageId: string) {
    if (viewMode() === "messages" && scrollDomToMessage(messageId)) {
      return;
    }

    const cid = currentChatId();
    if (!cid) return;

    const seq = ++jumpSeq;
    let filter: "all" | "deleted" = showOnlyDeleted() ? "deleted" : "all";
    let res = await fetchMessages(cid, { around: messageId, limit: 100, filter, silent: true });
    if (seq !== jumpSeq || currentChatId() !== cid) return;

    if (res && res.messages.length === 0 && filter === "deleted") {
      setShowOnlyDeleted(false);
      filter = "all";
      res = await fetchMessages(cid, { around: messageId, limit: 100, filter, silent: true });
      if (seq !== jumpSeq || currentChatId() !== cid) return;
    }

    if (res && res.messages.length > 0) {
      setMessages(res.messages);
      setHasMoreMessages(res.hasMore);
      setHasNewerMessages(res.hasNewer);
      const targetId = res.targetMessageId || messageId;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollDomToMessage(targetId);
        });
      });
    }
  }

  async function runSearchJump(cid: string, query: string, onlyDeleted: boolean, seq: number) {
    const matches = await searchChatMessages(cid, query, onlyDeleted, 100);
    if (seq !== searchSeq || currentChatId() !== cid) return;
    const ids = matches.map((m) => m.message_id);
    setSearchMatchIds(ids);
    setSearchMatchIndex(0);
    if (ids.length > 0) {
      jumpToMessage(ids[0]);
    }
  }

  async function loadInitialMedia(cid: string, seq: number) {
    setGalleryMedia([]);
    setGalleryHasMore(false);
    setGalleryLoading(true);
    try {
      const res = await fetchMessages(cid, { limit: 60, filter: "media", silent: true });
      if (seq !== mediaSeq || currentChatId() !== cid || viewMode() !== "media") return;
      if (res) {
        setGalleryMedia(mergeMediaGallery([], [...res.messages].reverse()));
        setGalleryHasMore(res.hasMore);
      }
    } finally {
      if (seq === mediaSeq) setGalleryLoading(false);
    }
  }

  // Trigger full-history chat search jump when opening a chat from search
  createEffect(() => {
    const cid = currentChatId();
    const mode = viewMode();
    const q = jumpToQuery();

    if (!cid) {
      setSearchMatchIds([]);
      setSearchMatchIndex(0);
      setViewMode("messages");
      return;
    }

    if (mode === "messages" && q) {
      setJumpToQuery(null);
      const seq = ++searchSeq;
      void runSearchJump(cid, q, showOnlyDeleted(), seq);
    }
  });

  // Load server-side media gallery across full history when Media tab is active
  createEffect(() => {
    const cid = currentChatId();
    const mode = viewMode();

    if (!cid || mode !== "media") {
      if (!cid) {
        setGalleryMedia([]);
        setGalleryHasMore(false);
        setGalleryLoading(false);
      }
      return;
    }

    const seq = ++mediaSeq;
    void loadInitialMedia(cid, seq);
  });

  async function loadMoreMedia() {
    const cid = currentChatId();
    const current = galleryMedia();
    if (!cid || current.length === 0 || !galleryHasMore() || galleryLoading()) return;

    const seq = mediaSeq;
    setGalleryLoading(true);
    try {
      const oldest = current[current.length - 1];
      const res = await fetchMessages(cid, {
        limit: 60,
        before: oldest.timestamp,
        beforeId: oldest.message_id,
        filter: "media",
        silent: true,
      });
      if (seq !== mediaSeq || currentChatId() !== cid) return;
      if (res) {
        setGalleryMedia((prev) => mergeMediaGallery(prev, [...res.messages].reverse()));
        setGalleryHasMore(res.hasMore);
      }
    } finally {
      if (seq === mediaSeq) setGalleryLoading(false);
    }
  }

  async function handleShowOnlyDeletedChange(nextVal: boolean) {
    setShowOnlyDeleted(nextVal);
    const cid = currentChatId();
    if (!cid) return;

    const seq = ++filterSeq;
    setHasNewerMessages(false);
    setSearchMatchIds([]);
    setSearchMatchIndex(0);
    const filter = nextVal ? "deleted" : "all";

    setIsFetchingMessages(true);
    try {
      const res = await fetchMessages(cid, { limit: 100, filter, silent: true });
      if (seq !== filterSeq || currentChatId() !== cid) return;
      if (res) {
        setMessages(res.messages);
        setHasMoreMessages(res.hasMore);
        setHasNewerMessages(false);
        if (!nextVal) {
          messageCache.set(cid, { messages: res.messages, hasMore: res.hasMore });
        }
      }
    } finally {
      if (seq === filterSeq) setIsFetchingMessages(false);
    }
  }

  async function loadOlderMessages() {
    const cid = currentChatId();
    const current = messages();
    if (!cid || current.length === 0 || !hasMoreMessages() || isLoadingOlder() || isFetchingMessages()) return;

    setIsLoadingOlder(true);
    const filter = showOnlyDeleted() ? "deleted" : "all";
    try {
      const oldest = current[0];
      const res = await fetchMessages(cid, {
        limit: 100,
        before: oldest.timestamp,
        beforeId: oldest.message_id,
        filter,
        silent: true,
      });
      if (currentChatId() !== cid || (showOnlyDeleted() ? "deleted" : "all") !== filter) return;
      if (res) {
        setMessages((prev) => dedupeMergeSorted(prev, res.messages));
        setHasMoreMessages(res.hasMore);
      }
    } finally {
      setIsLoadingOlder(false);
    }
  }

  async function loadNewerMessages() {
    const cid = currentChatId();
    const current = messages();
    if (!cid || current.length === 0 || !hasNewerMessages() || isLoadingNewer() || isFetchingMessages()) return;

    setIsLoadingNewer(true);
    const filter = showOnlyDeleted() ? "deleted" : "all";
    const prevScrollHeight = containerRef?.scrollHeight ?? 0;
    const prevScrollTop = containerRef?.scrollTop ?? 0;
    try {
      const newest = current[current.length - 1];
      const res = await fetchMessages(cid, {
        limit: 100,
        after: newest.timestamp,
        afterId: newest.message_id,
        filter,
        silent: true,
      });
      if (currentChatId() !== cid || (showOnlyDeleted() ? "deleted" : "all") !== filter) return;
      if (res) {
        setMessages((prev) => dedupeMergeSorted(prev, res.messages));
        setHasNewerMessages(res.hasNewer);
        requestAnimationFrame(() => {
          if (containerRef) {
            const newScrollHeight = containerRef.scrollHeight;
            containerRef.scrollTop = prevScrollTop - (newScrollHeight - prevScrollHeight);
          }
        });
      }
    } finally {
      setIsLoadingNewer(false);
    }
  }

  async function jumpToLatest() {
    const cid = currentChatId();
    if (!cid) return;

    const filter = showOnlyDeleted() ? "deleted" : "all";
    setIsFetchingMessages(true);
    try {
      const res = await fetchMessages(cid, { limit: 100, filter, silent: true });
      if (currentChatId() === cid && res) {
        setMessages(res.messages);
        setHasMoreMessages(res.hasMore);
        setHasNewerMessages(false);
        if (filter === "all") {
          messageCache.set(cid, { messages: res.messages, hasMore: res.hasMore });
        }
        requestAnimationFrame(() => scrollToBottom("smooth"));
      }
    } finally {
      setIsFetchingMessages(false);
    }
  }

  function navigateMatch(dir: 1 | -1) {
    const ids = searchMatchIds();
    if (ids.length === 0) return;
    const next = (searchMatchIndex() + dir + ids.length) % ids.length;
    setSearchMatchIndex(next);
    jumpToMessage(ids[next]);
  }

  // Track scroll position for pagination + scroll-to-bottom button + sticky date
  function handleScroll() {
    if (!containerRef) return;

    if (viewMode() === "media") {
      const { scrollTop, scrollHeight, clientHeight } = containerRef;
      if (scrollHeight - scrollTop - clientHeight < 300 && galleryHasMore() && !galleryLoading()) {
        loadMoreMedia();
      }
      return;
    }

    const { scrollTop, scrollHeight, clientHeight } = containerRef;
    const isAtBottom = Math.abs(scrollTop) < 150 && !hasNewerMessages();
    setShowScrollBottom(!isAtBottom);

    const maxScroll = scrollHeight - clientHeight;
    if (maxScroll > 0 && maxScroll - Math.abs(scrollTop) < 300 && hasMoreMessages() && !isLoadingOlder() && !isFetchingMessages()) {
      loadOlderMessages();
    }
    if (hasNewerMessages() && Math.abs(scrollTop) < 200 && !isLoadingNewer() && !isFetchingMessages()) {
      loadNewerMessages();
    }

    // Throttled sticky date update via rAF
    if (stickyRafId) return;
    stickyRafId = requestAnimationFrame(() => {
      stickyRafId = 0;
      updateStickyDate();
    });
  }

  function updateStickyDate() {
    if (!containerRef) return;
    const sentinels = containerRef.querySelectorAll<HTMLElement>("[data-date-sentinel]");
    if (!sentinels.length) return;

    const containerTop = containerRef.getBoundingClientRect().top + 40;
    let bestDate: string | null = null;
    let bestDist = Infinity;

    for (const el of sentinels) {
      const dist = el.getBoundingClientRect().top - containerTop;
      if (dist <= 10 && Math.abs(dist) < bestDist) {
        bestDist = Math.abs(dist);
        bestDate = el.dataset.dateSentinel || null;
      }
    }
    // If nothing crossed the top yet, use the last sentinel (oldest date at scroll top)
    if (!bestDate) bestDate = sentinels[sentinels.length - 1].dataset.dateSentinel || null;
    if (bestDate) setStickyDate(bestDate);
  }

  onCleanup(() => { if (stickyRafId) cancelAnimationFrame(stickyRafId); });

  function scrollToBottom(behavior: ScrollBehavior = "smooth") {
    if (containerRef) {
      containerRef.scrollTo({
        top: 0,
        behavior,
      });
    }
  }

  const displayMessages = createMemo(() => {
    const msgs = messages();
    if (showOnlyDeleted()) return msgs.filter((m) => m.is_deleted);
    return msgs;
  });

  function closeLightbox() {
    setLightboxSrc(null);
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (lightboxSrc()) closeLightbox();
      else back();
    }
  }

  onMount(() => {
    document.addEventListener("keydown", handleKeyDown);
  });

  onCleanup(() => {
    document.removeEventListener("keydown", handleKeyDown);
  });

  function back() {
    setCurrentChatId(null);
  }

  // ⚡ Bolt Optimization: Cache message IDs into a Map to prevent O(N) array scans
  // for every quoted message during rendering. This reduces the time complexity
  // of finding quoted stanzas from O(N^2) to O(N).
  const messageMap = createMemo(() => {
    const map = new Map<string, typeof messages extends () => (infer T)[] ? T : never>();
    for (const m of messages()) {
      map.set(m.message_id, m);
      if (m.original_id) map.set(m.original_id, m);
    }
    return map;
  });

  function findMessageByStanzaId(stanzaId: string) {
    return messageMap().get(stanzaId);
  }

  return (
    <>
      <Show when={!currentChatId()}>
        <div class="flex-1 flex flex-col items-center justify-center gap-6 p-10 bg-bg">
          <div
            class="flex items-center justify-center w-24 h-24 rounded-lg bg-surface border border-border text-text-secondary"
            aria-hidden="true"
          >
            <MessageSquareIcon size={48} stroke-width={1} />
          </div>
          <div class="text-center">
            <h2 class="text-display-md text-text-display">
              CONVERSATIONS
            </h2>
            <p class="text-body-sm max-w-85 mx-auto mt-4 text-text-secondary uppercase tracking-wider font-mono">
              SELECT A CONVERSATION TO VIEW MESSAGE HISTORY. DELETED CONTENT IS AUTOMATICALLY PRESERVED AND HIGHLIGHTED.
            </p>
          </div>
          <button
            class="btn btn-secondary mt-4"
            onClick={() => setView("settings")}
          >
            <SettingsIcon size={14} class="mr-2" />
            SETTINGS
          </button>
        </div>
      </Show>


      <Show when={currentChatId()}>
        <ChatHeader
          chat={chat()}
          chatId={currentChatId()!}
          showOnlyDeleted={showOnlyDeleted()}
          onShowOnlyDeletedChange={handleShowOnlyDeletedChange}
          viewMode={viewMode()}
          onViewModeChange={setViewMode}
          onBack={back}
        />

        <Show when={searchMatchIds().length > 0}>
          <div class="flex items-center justify-between px-4 py-2 bg-surface-raised border-b border-border text-[12px] text-text-secondary gap-3 shrink-0 animate-in slide-in-from-top-1 duration-200">
          <div class="flex items-center gap-2">
            <SearchIcon size={13} class="text-accent" />
            <span class="text-caption">
              <span class="text-text-primary font-bold tabular-nums">[{searchMatchIndex() + 1}</span>
              {" / "}
              <span class="text-text-primary font-bold tabular-nums">{searchMatchIds().length}]</span>
              {" MATCHES"}
            </span>
          </div>
            <div class="flex items-center gap-2">
              <button
                class="w-8 h-8 rounded-full bg-surface hover:bg-surface-raised border border-border flex items-center justify-center transition-all active:tick disabled:opacity-30"
                onClick={() => navigateMatch(-1)}
                aria-label="Previous match"
              >
                <ArrowUpIcon size={12} stroke-width={2} />
              </button>
              <button
                class="w-8 h-8 rounded-full bg-surface hover:bg-surface-raised border border-border flex items-center justify-center transition-all active:tick"
                onClick={() => navigateMatch(1)}
                aria-label="Next match"
              >
                <ArrowDownIcon size={12} stroke-width={2} />
              </button>
              <button
                class="btn btn-ghost p-0 w-8 h-8 flex items-center justify-center active:tick ml-1"
                onClick={() => { setSearchMatchIds([]); setSearchMatchIndex(0); }}
                aria-label="Clear search"
              >
                <XIcon size={12} />
              </button>
            </div>
          </div>
        </Show>

        <div class="flex-1 flex flex-col overflow-hidden relative">
          {/* Sticky date header */}
          <Show when={viewMode() === "messages" && displayMessages().length > 0 && (stickyDate() || displayMessages().length > 0)}>
            <div class="absolute top-0 left-0 right-0 z-30 flex justify-center pt-3 pb-1 pointer-events-none">
              <span class="bg-surface/95 text-text-secondary text-[11px] font-bold py-1.5 px-4 rounded-full border border-border uppercase tracking-widest pointer-events-auto transition-all duration-200">
                {stickyDate() || formatDateForTimestamp(displayMessages()[displayMessages().length - 1].timestamp)}
              </span>
            </div>
          </Show>

          <div
            class="flex-1 overflow-y-auto scrollbar-thin bg-surface flex"
            classList={{
              "flex-col-reverse": viewMode() === "messages",
              "flex-col": viewMode() === "media",
            }}
            ref={(el) => (containerRef = el)}
            onScroll={handleScroll}
          >
            <Show when={viewMode() === "messages"}>
              <Show
                when={displayMessages().length > 0}
                fallback={
                  <div class="flex flex-col items-center justify-center p-12 text-text-disabled text-[10px] font-mono font-bold uppercase tracking-[0.3em] text-center gap-1 opacity-60 min-h-full">
                    {isFetchingMessages() ? "LOADING_MESSAGES..." : `NO_${showOnlyDeleted() ? "DELETED_" : ""}MESSAGES_LOGGED`}
                  </div>
                }
              >
                <MessageList
                  messages={displayMessages()}
                  isGroup={!!chat()?.is_group}
                  onImageClick={setLightboxSrc}
                  onQuoteClick={jumpToMessage}
                  findMessage={findMessageByStanzaId}
                  highlightQuery={searchQuery()}
                  hasMore={hasMoreMessages()}
                  isLoadingOlder={isLoadingOlder()}
                  onLoadOlder={loadOlderMessages}
                  isLoadingNewer={isLoadingNewer()}
                />
              </Show>
            </Show>

            <Show when={viewMode() === "media"}>
              <MediaGallery
                messages={galleryMedia()}
                onImageClick={setLightboxSrc}
                onJumpToMessage={(id: string) => {
                  setViewMode("messages");
                  requestAnimationFrame(() => {
                    requestAnimationFrame(() => jumpToMessage(id));
                  });
                }}
                hasMore={galleryHasMore()}
                loading={galleryLoading()}
                onLoadMore={loadMoreMedia}
              />
            </Show>
          </div>

          {/* Scroll to Bottom Button - Fixed Position Relative to Parent */}
          <Show when={viewMode() === "messages" && (showScrollBottom() || hasNewerMessages()) && displayMessages().length > 0}>
            <button
              class="absolute bottom-6 right-6 w-11 h-11 bg-surface text-text-secondary border border-border rounded-full flex items-center justify-center hover:scale-105 hover:bg-surface-raised active:scale-95 cursor-pointer transition-all animate-in fade-in slide-in-from-bottom-2 z-20"
              onClick={() => (hasNewerMessages() ? jumpToLatest() : scrollToBottom())}
              aria-label="Scroll to bottom"
            >
              <ArrowDownIcon size={20} stroke-width={2.5} />
            </button>
          </Show>
        </div>
      </Show>

      <Show when={lightboxSrc()}>
        <div
          class="fixed inset-0 z-3000 bg-bg/95 flex items-center justify-center p-4 animate-in fade-in duration-300"
          onClick={closeLightbox}
          role="dialog"
          aria-label="Image preview"
        >
          <button
            class="absolute top-6 right-6 w-12 h-12 bg-surface-raised hover:bg-border rounded-full flex items-center justify-center text-text-primary transition-all active:scale-90 border border-border "
            onClick={closeLightbox}
            aria-label="Close preview"
          >
            <XIcon size={24} />
          </button>
          <img
            src={lightboxSrc()!}
            alt="Full size preview"
            class="max-w-full max-h-full object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      </Show>
    </>
  );
}
