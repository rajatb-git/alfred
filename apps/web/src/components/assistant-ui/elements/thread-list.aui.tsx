"use client";

import {
  AuiIf,
  ThreadListItemMorePrimitive,
  ThreadListItemPrimitive,
  ThreadListPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  DownloadIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  createContext,
  type FC,
  Fragment,
  forwardRef,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useRunningChats } from "@/features/chats/running";
import { useChatSearch } from "@/features/chats/search";
import { shortDate } from "@/features/settings/parts";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { UNDO_DELETE_MS, undoDelete } from "@/runtime/thread-list-adapter";
import { browserTimezone } from "@/stores/chat-settings";

/** While searching, the chats whose messages match, as chat id to the line that matched. */
const SearchSnippets = createContext<Map<string, string>>(new Map());

export const ThreadList: FC = () => {
  const [search, setSearch] = useState("");
  const hasThreads = useAuiState((s) => s.threads.threadIds.length > 0);
  const snippets = useChatSearch(hasThreads ? search : "");

  return (
    <ThreadListRoot>
      <ThreadListNew />
      {hasThreads && (
        <ThreadListSearch
          value={search}
          onValueChange={setSearch}
          // Enter opens the chat when the search leaves just one.
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !search.trim()) return;
            const list = event.currentTarget.closest('[data-slot="aui_thread-list-root"]');
            const found = list?.querySelectorAll<HTMLElement>(
              '[data-slot="aui_thread-list-item-trigger"]',
            );
            if (found?.length === 1) found[0]!.click();
          }}
        />
      )}
      <SearchSnippets.Provider value={snippets}>
        <ThreadListItems searchQuery={hasThreads ? search : ""} />
      </SearchSnippets.Provider>
    </ThreadListRoot>
  );
};

export const ThreadListSearch = forwardRef<
  HTMLInputElement,
  Omit<ComponentPropsWithoutRef<typeof Input>, "value" | "onChange"> & {
    value: string;
    onValueChange: (value: string) => void;
  }
>(({ className, value, onValueChange, ...props }, ref) => {
  return (
    <div data-slot="aui_thread-list-search" className="relative px-0.5 py-1">
      <SearchIcon
        data-slot="aui_thread-list-search-icon"
        className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
      />
      <Input
        ref={ref}
        type="search"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        aria-label="Search chats"
        placeholder="Search chats"
        className={cn("h-8 ps-8 text-sm", className)}
        {...props}
      />
    </div>
  );
});

ThreadListSearch.displayName = "ThreadListSearch";

export const ThreadListRoot: FC<ComponentPropsWithoutRef<typeof ThreadListPrimitive.Root>> = ({
  className,
  ...props
}) => {
  return (
    <ThreadListPrimitive.Root
      data-slot="aui_thread-list-root"
      className={cn("flex flex-col gap-0.5", className)}
      {...props}
    />
  );
};

export const ThreadListItems: FC<ComponentPropsWithoutRef<"div"> & { searchQuery?: string }> = ({
  className,
  searchQuery = "",
  ...props
}) => {
  return (
    <div
      data-slot="aui_thread-list-items"
      className={cn("flex flex-col gap-0.5 empty:hidden", className)}
      {...props}
    >
      <AuiIf condition={(s) => s.threads.isLoading}>
        <ThreadListSkeleton />
      </AuiIf>
      <AuiIf condition={(s) => !s.threads.isLoading}>
        <ThreadListItemGroups searchQuery={searchQuery} />
        <FoldedChats title="Voice chats" isVoice searchQuery={searchQuery} />
        <FoldedChats title="Archived chats" searchQuery={searchQuery} />
      </AuiIf>
    </div>
  );
};

type ChatItem = { title?: string; remoteId?: string };

/** Whether a chat has the words searched for in its title, or in what was said in it. */
const isFound = (item: ChatItem | undefined, query: string, snippets: Map<string, string>) =>
  !query ||
  (item?.title || "New Chat").toLowerCase().includes(query) ||
  snippets.has(item?.remoteId ?? "");

const isVoiceChat = (id: string) => id.startsWith("voice-");

/**
 * Archived chats, folded away under the list, each with a way back. What was said by voice
 * starts out archived and has its own fold.
 */
const FoldedChats: FC<{ title: string; isVoice?: boolean; searchQuery: string }> = ({
  title,
  isVoice = false,
  searchQuery,
}) => {
  const aui = useAui();
  const allArchived = useAuiState((s) => s.threads.archivedThreadIds);
  const threadItems = useAuiState((s) => s.threads.threadItems);
  const snippets = useContext(SearchSnippets);
  const [isClearing, setIsClearing] = useState(false);
  const query = searchQuery.trim().toLowerCase();
  const items = new Map(threadItems.map((item) => [item.id, item]));
  const ids = allArchived
    .filter((id) => isVoiceChat(id) === isVoice && isFound(items.get(id), query, snippets))
    .sort((a, b) => Number(items.get(b)?.lastMessageAt) - Number(items.get(a)?.lastMessageAt));
  if (!ids.length) return null;

  const clear = async () => {
    try {
      for (const id of ids)
        await api(`/api/threads/${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch {
      toast.error("Not all of them were deleted. Try again.");
    }
    await aui.threads().reload();
  };

  return (
    // While searching it's open, as what was found is in it.
    <details
      key={query ? "found" : "all"}
      open={Boolean(query)}
      className="group/archived mt-3 px-2.5 text-sm"
    >
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer py-1.5 text-xs select-none">
        {title} ({ids.length})
      </summary>
      {isVoice && !query && (
        <Button
          variant="ghost"
          className="text-muted-foreground h-8 px-2 text-xs font-normal"
          onClick={() => setIsClearing(true)}
        >
          Delete all voice chats
        </Button>
      )}
      <ul aria-label={title} className="mt-1 flex flex-col gap-0.5">
        {ids.map((id) => {
          const { title: name, lastMessageAt } = items.get(id) ?? {};
          const shown = (isVoice ? name?.replace(/^Voice: /, "") : name) || "New chat";
          return (
            <li key={id} className="flex items-center gap-1">
              <Button
                variant="ghost"
                className="h-8 min-w-0 flex-1 justify-start gap-2 px-2 font-normal"
                // Looking at a voice chat leaves it here; the button beside it moves it.
                onClick={() => aui.threads().switchToThread(id, { unarchive: !isVoice })}
              >
                <span className="truncate">{shown}</span>
                {isVoice && lastMessageAt && (
                  <span className="text-muted-foreground ms-auto shrink-0 text-xs">
                    {shortDate(lastMessageAt.toISOString())}
                  </span>
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={`Restore ${shown}`}
                onClick={() => aui.threads().item({ id }).unarchive()}
              >
                <ArchiveRestoreIcon className="size-4" />
              </Button>
            </li>
          );
        })}
      </ul>
      <AlertDialog open={isClearing} onOpenChange={setIsClearing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {ids.length} voice chats?</AlertDialogTitle>
            <AlertDialogDescription>
              They can't be brought back. What Alfred did for you in them stays done, and voice
              chats you've restored to your list are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void clear()}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </details>
  );
};

const dateGroupLabel = (
  date: Date | undefined,
  startOfToday: number,
  startOfYesterday: number,
): string => {
  if (!date || date.getTime() >= startOfToday) return "Today";
  if (date.getTime() >= startOfYesterday) return "Yesterday";
  return "Earlier";
};

const startOfLocalDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const subscribeToNextDay = (onDayChange: () => void) => {
  let timeout: number;
  const scheduleNextDay = () => {
    const now = new Date();
    const startOfTomorrow = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
    ).getTime();
    timeout = window.setTimeout(() => {
      onDayChange();
      scheduleNextDay();
    }, startOfTomorrow - now.getTime());
  };
  scheduleNextDay();
  return () => window.clearTimeout(timeout);
};

const getStartOfToday = () => startOfLocalDay(new Date());

// A server render and hydration see no day start, so a prerender never reads
// the clock; a client-only mount groups on its first render.
const getServerStartOfToday = () => undefined;

const useStartOfToday = () =>
  useSyncExternalStore<number | undefined>(
    subscribeToNextDay,
    getStartOfToday,
    getServerStartOfToday,
  );

export type ThreadListGroup = { label: string; indices: number[] };

/**
 * Filters the thread list by title and by what was said, and buckets the matches by last activity
 * (Today, Yesterday, Earlier). `groups` is null when no thread carries a date
 * or while the local day start is unknown during server render and hydration,
 * in which case `filteredIndices` keeps the runtime order.
 */
export const useThreadListGroups = (searchQuery = "") => {
  const threadIds = useAuiState((s) => s.threads.threadIds);
  const threadItems = useAuiState((s) => s.threads.threadItems);

  const query = searchQuery.trim().toLowerCase();
  const snippets = useContext(SearchSnippets);
  const startOfToday = useStartOfToday();

  return useMemo(() => {
    const itemsById = new Map(threadItems.map((item) => [item.id, item]));
    const dates = threadIds.map((id) => itemsById.get(id)?.lastMessageAt);
    const filteredIndices = threadIds
      .map((id, index) => ({ id, index }))
      .filter(({ id }) => isFound(itemsById.get(id), query, snippets))
      .map(({ index }) => index);
    if (startOfToday === undefined || !filteredIndices.some((index) => dates[index])) {
      return { threadIds, filteredIndices, groups: null };
    }

    const yesterday = new Date(startOfToday);
    yesterday.setDate(yesterday.getDate() - 1);
    const startOfYesterday = yesterday.getTime();
    const time = (index: number) => dates[index]?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const sorted = [...filteredIndices].sort((a, b) => time(b) - time(a));

    const result: ThreadListGroup[] = [];
    for (const index of sorted) {
      const label = dateGroupLabel(dates[index], startOfToday, startOfYesterday);
      const lastGroup = result[result.length - 1];
      if (lastGroup?.label === label) {
        lastGroup.indices.push(index);
      } else {
        result.push({ label, indices: [index] });
      }
    }
    return { threadIds, filteredIndices, groups: result };
  }, [threadIds, threadItems, query, snippets, startOfToday]);
};

const ThreadListItemGroups: FC<{ searchQuery?: string }> = ({ searchQuery = "" }) => {
  const { threadIds, filteredIndices, groups } = useThreadListGroups(searchQuery);
  const query = searchQuery.trim().toLowerCase();
  const snippets = useContext(SearchSnippets);
  const isInFold = useAuiState((s) =>
    s.threads.threadItems.some(
      (item) => s.threads.archivedThreadIds.includes(item.id) && isFound(item, query, snippets),
    ),
  );

  if (query && filteredIndices.length === 0) {
    if (isInFold) return null;
    return (
      <div data-slot="aui_thread-list-empty" className="text-muted-foreground px-2.5 py-4 text-sm">
        No chats mention that
      </div>
    );
  }

  if (!groups) {
    return filteredIndices.map((index) => (
      <ThreadListPrimitive.ItemByIndex
        key={threadIds[index]}
        index={index}
        components={{ ThreadListItem }}
      />
    ));
  }

  return groups.map((group) => (
    <Fragment key={group.label}>
      <div
        data-slot="aui_thread-list-group-label"
        className="text-muted-foreground px-2.5 pt-3 pb-1 text-xs font-medium"
      >
        {group.label}
      </div>
      {group.indices.map((index) => (
        <ThreadListPrimitive.ItemByIndex
          key={threadIds[index]}
          index={index}
          components={{ ThreadListItem }}
        />
      ))}
    </Fragment>
  ));
};

export const ThreadListNew = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof Button> & { labelClassName?: string }
>(({ className, labelClassName, children, ...props }, ref) => {
  return (
    <ThreadListPrimitive.New asChild>
      <Button
        ref={ref}
        variant="ghost"
        data-slot="aui_thread-list-new"
        className={cn(
          "hover:bg-muted data-active:bg-muted h-8 justify-start gap-2 rounded-md px-2.5 text-sm font-normal",
          className,
        )}
        {...props}
      >
        {children ?? (
          <>
            <PlusIcon data-slot="aui_thread-list-new-icon" className="size-4 shrink-0" />
            <span
              data-slot="aui_thread-list-new-label"
              className={cn("whitespace-nowrap", labelClassName)}
            >
              New chat
            </span>
          </>
        )}
      </Button>
    </ThreadListPrimitive.New>
  );
});

ThreadListNew.displayName = "ThreadListNew";

const ThreadListSkeleton: FC = () => {
  return (
    <div role="status" aria-label="Loading chats" className="flex flex-col gap-0.5">
      {Array.from({ length: 5 }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          data-slot="aui_thread-list-skeleton-wrapper"
          className="flex h-8 items-center px-2.5"
        >
          <Skeleton
            data-slot="aui_thread-list-skeleton"
            className="h-3.5 w-full motion-reduce:animate-none"
          />
        </div>
      ))}
    </div>
  );
};

export const ThreadListItem: FC = () => {
  const isReceiving = useAuiState((s) => s.threadListItem.isRunning);
  const chatId = useAuiState((s) => s.threadListItem.remoteId);
  const title = useAuiState((s) => s.threadListItem.title);
  const snippet = useContext(SearchSnippets).get(chatId ?? "");
  const { data: running } = useRunningChats();
  const isRunning = isReceiving || Boolean(chatId && running?.includes(chatId));
  const [isRenaming, setIsRenaming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    if (isRenaming || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    triggerRef.current?.focus();
  }, [isRenaming]);

  return (
    <ThreadListItemPrimitive.Root
      data-slot="aui_thread-list-item"
      className="group hover:bg-muted focus-visible:bg-muted data-active:bg-muted has-focus-visible:bg-muted has-data-[state=open]:bg-muted relative flex min-h-8 items-center rounded-md transition-colors focus-visible:outline-none"
    >
      {isRenaming ? (
        <ThreadListItemRename
          onDone={(restoreFocus) => {
            restoreFocusRef.current = restoreFocus;
            setIsRenaming(false);
          }}
        />
      ) : (
        <ThreadListItemPrimitive.Trigger
          ref={triggerRef}
          data-slot="aui_thread-list-item-trigger"
          className="focus-visible:ring-ring/50 flex min-w-0 flex-1 items-center self-stretch rounded-md px-2.5 py-1.5 text-start text-sm outline-none group-hover:pe-9 group-has-focus-visible:pe-9 group-has-data-[state=open]:pe-9 group-data-active:pe-9 focus-visible:ring-1"
        >
          {isRunning && (
            <Loader2Icon
              aria-hidden
              data-slot="aui_thread-list-item-running"
              className="text-muted-foreground me-1.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
            />
          )}
          <span className="min-w-0 flex-1">
            <span data-slot="aui_thread-list-item-title" className="block truncate">
              <ThreadListItemPrimitive.Title fallback="New Chat" />
            </span>
            {snippet && snippet !== title && (
              <span className="text-muted-foreground block truncate text-xs">{snippet}</span>
            )}
          </span>
          {isRunning && <span className="sr-only">Running</span>}
        </ThreadListItemPrimitive.Trigger>
      )}
      <ThreadListItemMore onRename={() => setIsRenaming(true)} />
    </ThreadListItemPrimitive.Root>
  );
};

const ThreadListItemRename: FC<{
  onDone: (restoreFocus: boolean) => void;
}> = ({ onDone }) => {
  const aui = useAui();
  const title = useAuiState((s) => s.threadListItem.title) ?? "";
  const [value, setValue] = useState(title);
  const settledRef = useRef(false);
  const selectedRef = useRef(false);

  // Handlers read the input from their event because React 18 drops a `ref` passed to the function component `Input`.
  const commit = (input: HTMLInputElement | null) => {
    if (settledRef.current) return;
    settledRef.current = true;

    const next = value.trim();
    if (!next || next === title) {
      onDone(input !== null);
      return;
    }

    // Deferred so a synchronous throw lands on the rejection path too.
    Promise.resolve()
      .then(() => aui.threadListItem.rename(next))
      .then(
        () => {
          onDone(input?.matches(":focus") === true);
        },
        () => {
          settledRef.current = false;
        },
      );
  };

  const cancel = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    onDone(true);
  };

  return (
    <Input
      autoFocus
      data-slot="aui_thread-list-item-rename"
      aria-label="Rename chat"
      value={value}
      className="h-7 min-w-0 flex-1 ps-2.5 pe-9 text-sm"
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => {
        if (selectedRef.current) return;
        selectedRef.current = true;
        event.currentTarget.select();
      }}
      onBlur={() => commit(null)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          commit(event.currentTarget);
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
    />
  );
};

const ThreadListItemMore: FC<{ onRename: () => void }> = ({ onRename }) => {
  const aui = useAui();
  const chatTitle = useAuiState((s) => s.threadListItem.title) || "New chat";
  const onDelete = () => {
    const { id, remoteId, title } = aui.threadListItem().getState();
    const wasOpen = aui.threads().getState().mainThreadId === id;
    void aui.threadListItem().delete();
    if (!remoteId) return;
    toast("Chat deleted", {
      description: title,
      duration: UNDO_DELETE_MS,
      action: {
        label: "Undo",
        onClick: () => {
          if (!undoDelete(remoteId)) return;
          void aui
            .threads()
            .reload()
            .then(() => wasOpen && aui.threads().switchToThread(remoteId));
        },
      },
    });
    // The chat's row is gone, so focus Undo: Enter brings it back, and the toast stays while focused.
    setTimeout(() =>
      document
        .querySelector<HTMLElement>('[data-sonner-toast][data-front="true"] [data-action]')
        ?.focus(),
    );
  };
  const onArchive = () => {
    const { id, title } = aui.threadListItem().getState();
    aui.threadListItem().archive();
    toast("Chat archived", {
      description: title,
      action: { label: "Undo", onClick: () => aui.threads().item({ id }).unarchive() },
    });
  };
  const onExport = () => {
    const { remoteId } = aui.threadListItem().getState();
    // The answer is a file, so the browser downloads it and the page stays.
    if (remoteId) {
      const query = new URLSearchParams({ timezone: browserTimezone() });
      window.location.assign(`/api/threads/${encodeURIComponent(remoteId)}/export?${query}`);
    }
  };
  return (
    <ThreadListItemMorePrimitive.Root sharedFocusGroup>
      <ThreadListItemMorePrimitive.Trigger asChild>
        <Button
          variant="ghost"
          size="icon"
          data-slot="aui_thread-list-item-more"
          className="data-[state=open]:bg-accent absolute end-1.5 top-1/2 size-6 -translate-y-1/2 p-0 opacity-0 pointer-coarse:size-8 pointer-coarse:opacity-100 group-hover:opacity-100 group-has-focus-visible:opacity-100 group-data-active:opacity-100 data-[state=open]:opacity-100"
        >
          <MoreHorizontalIcon className="size-3.5" />
          <span className="sr-only">More options for {chatTitle}</span>
        </Button>
      </ThreadListItemMorePrimitive.Trigger>
      <ThreadListItemMorePrimitive.Content
        side="right"
        align="start"
        sideOffset={6}
        data-slot="aui_thread-list-item-more-content"
        className="bg-popover text-popover-foreground data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:animate-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-32 overflow-hidden rounded-xl border p-1.5 motion-reduce:data-[state=closed]:animate-none motion-reduce:data-[state=open]:animate-none"
      >
        <ThreadListItemMorePrimitive.Item
          data-slot="aui_thread-list-item-more-item"
          className="hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none"
          onSelect={onRename}
        >
          <PencilIcon className="size-4" />
          Rename
        </ThreadListItemMorePrimitive.Item>
        <ThreadListItemMorePrimitive.Item
          data-slot="aui_thread-list-item-more-item"
          className="hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none"
          onSelect={onArchive}
        >
          <ArchiveIcon className="size-4" />
          Archive
        </ThreadListItemMorePrimitive.Item>
        <ThreadListItemMorePrimitive.Item
          data-slot="aui_thread-list-item-more-item"
          className="hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none"
          onSelect={onExport}
        >
          <DownloadIcon className="size-4" />
          Export for debugging
        </ThreadListItemMorePrimitive.Item>
        <ThreadListItemMorePrimitive.Item
          data-slot="aui_thread-list-item-more-item"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive focus:bg-destructive/10 focus:text-destructive flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none"
          onSelect={onDelete}
        >
          <TrashIcon className="size-4" />
          Delete
        </ThreadListItemMorePrimitive.Item>
      </ThreadListItemMorePrimitive.Content>
    </ThreadListItemMorePrimitive.Root>
  );
};
