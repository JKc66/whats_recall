import { For, Show } from "solid-js";
import type { Message } from "../../types";
import { formatTime, mediaUrl } from "../../utils";
import { PlayIcon, MusicIcon, FileIcon } from "../Icons";

interface MediaGalleryProps {
  messages: Message[];
  onImageClick: (_src: string) => void;
  onJumpToMessage: (_id: string) => void;
  hasMore?: boolean;
  loading?: boolean;
  onLoadMore?: () => void;
}

export default function MediaGallery(props: MediaGalleryProps) {
  return (
    <div class="flex-1 p-6 pb-24">
      <Show
        when={props.messages.length > 0}
        fallback={
          <div class="flex flex-col items-center justify-center p-12 text-label text-center h-full gap-1 opacity-60">
            {props.loading ? "LOADING_MEDIA..." : "NO_MEDIA_LOGGED"}
          </div>
        }
      >
        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
          <For each={props.messages}>
            {(msg) => {
              const src = mediaUrl(msg.media_path!);
              const type = msg.type;
              return (
                <div
                  class="group relative aspect-square bg-surface-raised border border-border rounded-lg overflow-hidden cursor-pointer"
                  classList={{ "opacity-60 grayscale": !!msg.is_deleted }}
                >
                  <Show when={type === "image" || type === "sticker"}>
                    <img
                      src={src}
                      alt={type === "sticker" ? "Sticker message" : "Image message"}
                      loading="lazy"
                      class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset ring-accent"
                      onClick={() => props.onJumpToMessage(msg.message_id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          props.onJumpToMessage(msg.message_id);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      onError={(e) => {
                        (e.target as HTMLImageElement).style.display = "none";
                      }}
                    />
                  </Show>
                  <Show when={type === "video" || type === "ptv"}>
                    <div
                      class={`w-full h-full relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset ring-accent ${type === 'ptv' ? 'rounded-full scale-[0.85] overflow-hidden border-2 border-border shadow-inner' : ''}`}
                      onClick={() => props.onJumpToMessage(msg.message_id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          props.onJumpToMessage(msg.message_id);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                    >
                      <video
                        src={`${src}#t=0.5`}
                        preload="metadata"
                        class="w-full h-full object-cover"
                      />
                      <div class="absolute inset-0 flex items-center justify-center bg-bg/20 text-white">
                        <PlayIcon size={type === 'ptv' ? 20 : 24} fill="currentColor" stroke="none" />
                      </div>
                    </div>
                  </Show>
                  <Show when={type === "audio" || type === "ptt"}>
                    <div class="w-full h-full flex flex-col items-center justify-center bg-surface p-4 gap-2">
                      <div class="text-accent">
                        <MusicIcon size={28} stroke-width={1.5} />
                      </div>
                      <audio
                        src={src}
                        controls
                        preload="metadata"
                        class="w-full h-8 opacity-40 hover:opacity-100 transition-opacity"
                      />
                    </div>
                  </Show>
                  <Show when={type === "document"}>
                    <div class="w-full h-full flex flex-col items-center justify-center bg-surface p-4 gap-2">
                      <div class="text-text-secondary">
                        <FileIcon size={28} stroke-width={1.5} />
                      </div>
                      <span class="text-[10px] font-mono text-text-disabled truncate w-full text-center">
                        {msg.media_filename || "Document"}
                      </span>
                    </div>
                  </Show>

                  <div class="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center p-4 text-center pointer-events-none group-hover:pointer-events-auto text-white">
                    <div class="mb-4">
                      <span class="text-[10px] font-mono tabular-nums opacity-80">
                        {formatTime(new Date(msg.timestamp * 1000))}
                      </span>
                      <Show when={!!msg.is_deleted}>
                        <div class="mt-1 text-[9px] font-bold text-accent uppercase tracking-widest">
                          Deleted
                        </div>
                      </Show>
                    </div>
                    <button
                      class="px-3 py-1.5 bg-[#222222] hover:bg-accent hover:border-accent hover:text-white border border-[#333333] rounded-md text-[11px] font-bold transition-all text-[#E8E8E8]"
                      onClick={() => props.onJumpToMessage(msg.message_id)}
                    >
                      Jump to message
                    </button>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
        <Show when={props.loading}>
          <div class="flex justify-center pt-6">
            <span class="text-label">LOADING_MEDIA...</span>
          </div>
        </Show>
        <Show when={!props.loading && props.hasMore}>
          <div class="flex justify-center pt-6">
            <button
              type="button"
              class="tag hover:border-text-primary hover:text-text-primary cursor-pointer transition-colors"
              onClick={() => props.onLoadMore?.()}
            >
              LOAD_MORE_MEDIA
            </button>
          </div>
        </Show>
      </Show>
    </div>
  );
}
