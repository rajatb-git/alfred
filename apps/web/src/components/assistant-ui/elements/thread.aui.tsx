"use client";

import type { AlfredMessageMetadata } from "@alfred/shared";
import {
  ActionBarMorePrimitive,
  ActionBarPrimitive,
  type AssistantState,
  AuiIf,
  BranchPickerPrimitive,
  ComposerPrimitive,
  ErrorPrimitive,
  type FileMessagePartComponent,
  groupPartByType,
  type ImageMessagePartComponent,
  MessagePrimitive,
  QueueItemPrimitive,
  SuggestionPrimitive,
  type TextMessagePartComponent,
  ThreadPrimitive,
  type ToolCallMessagePartComponent,
  unstable_useComposerInputHistory,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  CopyIcon,
  DownloadIcon,
  Loader2Icon,
  MicIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  PlayIcon,
  RefreshCwIcon,
  SquareIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  TriangleAlertIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import {
  type ComponentType,
  createContext,
  type FC,
  type PropsWithChildren,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ComposerAddAttachment,
  ComposerAttachments,
  UserMessageAttachments,
} from "@/components/assistant-ui/elements/attachment.aui";
import { File, getFileHref } from "@/components/assistant-ui/elements/file";
import { ThreadFollowupSuggestions } from "@/components/assistant-ui/elements/follow-up-suggestions.aui";
import { Image as MessageImage } from "@/components/assistant-ui/elements/image";
import { MarkdownText } from "@/components/assistant-ui/elements/markdown-text";
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from "@/components/assistant-ui/elements/reasoning.aui";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import {
  ToolGroupContent,
  ToolGroupRoot,
  ToolGroupTrigger,
} from "@/components/assistant-ui/elements/tool-group.aui";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isDropped, useWritingElsewhere } from "@/features/chats/running";
import { focusComposerEnd } from "@/features/composer/ComposerPopovers";
import { useComposerDraft } from "@/features/composer/drafts";
import { VisionWarning } from "@/features/composer/VisionWarning";
import { MessageSources } from "@/features/tools/web/MessageSources";
import { cn } from "@/lib/utils";

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

const DefaultToolGroup: FC<PropsWithChildren<{ group: ThreadGroupPart }>> = ({
  group,
  children,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <ToolGroupRoot
      variant="ghost"
      open={open || group.counts.requiresAction > 0}
      onOpenChange={setOpen}
    >
      <ToolGroupTrigger count={group.indices.length} active={group.status.type === "running"} />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};

const shouldShowComposerResume = (s: AssistantState) =>
  !!s.thread.canResume && s.composer.type === "thread" && s.composer.isEmpty;

const reasoningDuration = (timing: ThreadGroupPart["timing"]) =>
  timing?.completedAt === undefined
    ? undefined
    : Math.round((timing.completedAt - timing.startedAt) / 1000);

/**
 * Optional component overrides for the thread. `AssistantMessage` and
 * `Welcome` replace whole sections; the message slots override tool calls,
 * part groups, and the pending indicator. Tool UIs registered
 * by name (toolkit `render`, `useAssistantDataUI`) take precedence over
 * `ToolFallback`. When `TaskGroup` is set, tool calls that carry a nested
 * conversation and have no registered UI render through it instead of the
 * tool group; without it they render like any other tool call.
 * `ComposerExtra` renders in the composer's action row beside the attach
 * button. `standaloneTool` picks tool calls without a registered UI that
 * should still sit in the message rather than the folded tool group.
 */
export type ThreadComponents = {
  AssistantMessage?: ComponentType | undefined;
  Welcome?: ComponentType | undefined;
  Indicator?: ComponentType | undefined;
  ToolFallback?: ToolCallMessagePartComponent | undefined;
  ToolGroup?: ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
  ReasoningGroup?: ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
  TaskGroup?: ComponentType<{ group: ThreadGroupPart }> | undefined;
  ComposerExtra?: ComponentType | undefined;
  /** Rendered inside the composer's trigger root: `/` and `@` popovers. */
  ComposerPopovers?: ComponentType | undefined;
  /** Rendered after the last message, such as a note that a reply is still being written. */
  AfterMessages?: ComponentType | undefined;
  /** Rendered at the end of a finished reply's action bar, such as its timing. */
  MessageFooterExtra?: ComponentType | undefined;
  /** The icon beside a new-chat suggestion, from its `custom.icon`. */
  SuggestionIcon?: ComponentType<{ name: string | undefined }> | undefined;
  /** In the place of Send while the message box is empty: starts talking hands-free. */
  TalkButton?: ComponentType | undefined;
  /** The message box's placeholder. */
  composerPlaceholder?: string | undefined;
  standaloneTool?: ((toolName: string) => boolean) | undefined;
};

const messageGroupBy = groupPartByType({
  reasoning: ["group-chainOfThought", "group-reasoning"],
  "tool-call": ["group-chainOfThought", "group-tool"],
  "standalone-tool-call": [],
});

type ThreadGroupKey = "group-chainOfThought" | "group-reasoning" | "group-tool" | "group-task";

const TASK_GROUP_PATH: readonly ThreadGroupKey[] = ["group-chainOfThought", "group-task"];

type GroupBy = typeof taskAwareGroupBy;
const MEMO_KEY = Symbol.for("@assistant-ui/groupBy.memoKey");
const standaloneGroupBys = new WeakMap<GroupBy, WeakMap<(name: string) => boolean, GroupBy>>();

/** `groupBy` with the chosen tool calls lifted out of their groups. One per pair, so it memoizes. */
function withStandalone(groupBy: GroupBy, standalone?: (toolName: string) => boolean): GroupBy {
  if (!standalone) return groupBy;
  let byPick = standaloneGroupBys.get(groupBy);
  if (!byPick) standaloneGroupBys.set(groupBy, (byPick = new WeakMap()));
  let fn = byPick.get(standalone);
  if (!fn) {
    fn = ((part, context) =>
      part.type === "tool-call" &&
      !context?.toolUIs?.[part.toolName]?.length &&
      standalone(part.toolName)
        ? []
        : groupBy(part, context)) as GroupBy;
    const key = (groupBy as unknown as Record<symbol, string | undefined>)[MEMO_KEY];
    if (key) {
      (fn as unknown as Record<symbol, string>)[MEMO_KEY] = `${key}:standalone`;
    }
    byPick.set(standalone, fn);
  }
  return fn;
}

const taskAwareGroupBy = (
  part: Parameters<typeof messageGroupBy>[0],
  context?: Parameters<typeof messageGroupBy>[1],
): readonly ThreadGroupKey[] => {
  const path = messageGroupBy(part, context);
  return part.type === "tool-call" &&
    part.messages !== undefined &&
    path.length > 0 &&
    !context?.toolUIs?.[part.toolName]?.length
    ? TASK_GROUP_PATH
    : path;
};

export type ThreadProps = {
  components?: ThreadComponents | undefined;
  autoFocus?: boolean | undefined;
};

const EMPTY_COMPONENTS: ThreadComponents = {};

const ThreadComponentsContext = createContext<ThreadComponents>(EMPTY_COMPONENTS);

// Startup exposes a loading placeholder thread; treat it as a new chat so
// the composer mounts centered. Loads after startup keep the docked layout.
const isNewChatView = (s: AssistantState) =>
  s.thread.messages.length === 0 && (!s.thread.isLoading || s.threads.isLoading);

// A switched thread that is still fetching its history: skeleton, not welcome.
const isHistoryLoadingView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  s.thread.isLoading &&
  !s.thread.isDisabled &&
  !s.threads.isLoading;

const ThreadHistorySkeleton: FC = () => (
  <div
    data-slot="aui_thread-history-skeleton"
    role="status"
    className="animate-in fade-in fill-mode-both flex flex-col gap-y-6 [animation-delay:150ms] [animation-duration:200ms]"
  >
    <span className="sr-only">Loading conversation</span>
    <Skeleton className="ml-auto h-9 w-2/5 rounded-xl motion-reduce:animate-none" />
    <div className="flex flex-col gap-y-2">
      <Skeleton className="h-4 w-11/12 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-4/5 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-3/5 motion-reduce:animate-none" />
    </div>
    <Skeleton className="ml-auto h-9 w-1/3 rounded-xl motion-reduce:animate-none" />
    <div className="flex flex-col gap-y-2">
      <Skeleton className="h-4 w-10/12 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-2/3 motion-reduce:animate-none" />
    </div>
  </div>
);

export const Thread: FC<ThreadProps> = ({ components = EMPTY_COMPONENTS, autoFocus = true }) => {
  const isEmpty = useAuiState(isNewChatView);

  return (
    <ThreadComponentsContext.Provider value={components}>
      <ThreadRoot isEmpty={isEmpty} autoFocus={autoFocus} />
    </ThreadComponentsContext.Provider>
  );
};

/**
 * Opens a chat at its last message. Replies grow a little as they draw, after the first scroll,
 * so it follows them to the end for a moment, unless the owner scrolls first.
 */
function useOpenAtEnd() {
  const aui = useAui();
  const viewport = useRef<HTMLDivElement>(null);
  const threadId = useAuiState((s) => s.threads.mainThreadId);
  const loaded = useAuiState((s) => !s.thread.isLoading && s.thread.messages.length > 0);
  useEffect(() => {
    const element = viewport.current;
    const content = element?.firstElementChild;
    // A reply starting is placed by the viewport itself.
    if (!element || !content || !loaded || aui.thread().getState().isRunning) return;
    const toEnd = () => element.scrollTo({ top: element.scrollHeight, behavior: "instant" });
    toEnd();
    const observer = new ResizeObserver(toEnd);
    observer.observe(content);
    const stop = () => observer.disconnect();
    const timer = window.setTimeout(stop, 1500);
    element.addEventListener("wheel", stop, { once: true });
    element.addEventListener("touchstart", stop, { once: true });
    return () => {
      stop();
      window.clearTimeout(timer);
      element.removeEventListener("wheel", stop);
      element.removeEventListener("touchstart", stop);
    };
  }, [aui, threadId, loaded]);
  return viewport;
}

const ThreadRoot: FC<{ isEmpty: boolean; autoFocus: boolean }> = ({ isEmpty, autoFocus }) => {
  const { Welcome = ThreadWelcome, AfterMessages } = useContext(ThreadComponentsContext);
  const viewport = useOpenAtEnd();

  return (
    <ThreadPrimitive.Root
      className="aui-root aui-thread-root @container flex h-full flex-col"
      style={{
        ["--thread-max-width" as string]: "44rem",
        ["--composer-bg" as string]: "color-mix(in oklab, var(--color-muted) 30%, transparent)",
        ["--composer-radius" as string]: "1rem",
        ["--composer-padding" as string]: "8px",
      }}
    >
      <ThreadPrimitive.Viewport
        ref={viewport}
        turnAnchor="top"
        data-slot="aui_thread-viewport"
        className="relative flex flex-1 flex-col overflow-x-auto overflow-y-scroll scroll-smooth"
      >
        <div
          className={cn("mx-auto flex w-full max-w-(--thread-max-width) flex-1 flex-col px-4 pt-4")}
        >
          <AuiIf condition={isNewChatView}>
            <Welcome />
          </AuiIf>
          <AuiIf condition={isHistoryLoadingView}>
            <ThreadHistorySkeleton />
          </AuiIf>

          <ThreadLoadEarlier />

          <div data-slot="aui_message-group" className="mb-14 flex flex-col gap-y-6 empty:hidden">
            <ThreadPrimitive.Messages>{() => <ThreadMessage />}</ThreadPrimitive.Messages>
            <ThreadReplyStatus />
            {AfterMessages && <AfterMessages />}
          </div>

          <ThreadPrimitive.ViewportFooter
            className={cn(
              "aui-thread-viewport-footer flex flex-col gap-4 overflow-visible pb-4 md:pb-6",
              // Messages go out of sight under it, without a box around it in the light. In a new
              // chat it's in the middle with the greeting, below what floats at the top.
              isEmpty
                ? "mb-auto"
                : "from-background from-85% sticky bottom-0 mt-auto bg-linear-to-t to-transparent pt-4",
            )}
          >
            <ThreadScrollToBottom />
            <ThreadFollowupSuggestions />
            <Composer autoFocus={autoFocus} />
            <AuiIf condition={isNewChatView}>
              <ThreadSuggestions />
            </AuiIf>
          </ThreadPrimitive.ViewportFooter>
        </div>
      </ThreadPrimitive.Viewport>
    </ThreadPrimitive.Root>
  );
};

const ThreadMessage: FC = () => {
  const { AssistantMessage: AssistantMessageComponent = AssistantMessage } =
    useContext(ThreadComponentsContext);
  const role = useAuiState((s) => s.message.role);
  const isEditing = useAuiState((s) => s.message.composer.isEditing);
  const isSpoken = useAuiState((s) => s.message.metadata.modality === "voice");

  if (isEditing) return <EditComposer />;
  if (isSpoken) return <SpokenMessage />;
  if (role === "user") return <UserMessage />;
  return <AssistantMessageComponent />;
};

type VoiceRunPosition = "single" | "start" | "middle" | "end";

const useVoiceRunPosition = (): VoiceRunPosition =>
  useAuiState((s) => {
    const before = s.thread.messages[s.message.index - 1]?.metadata.modality === "voice";
    const after = s.thread.messages[s.message.index + 1]?.metadata.modality === "voice";
    if (before) return after ? "middle" : "end";
    return after ? "start" : "single";
  });

const SpokenText: TextMessagePartComponent = ({ text }) => (
  <p className="aui-spoken-message-text m-0">{text}</p>
);

const SpokenMessage: FC = () => {
  const role = useAuiState((s) => s.message.role);
  const position = useVoiceRunPosition();
  const isSpeaking = useAuiState(
    (s) => s.message.role === "assistant" && s.message.status?.type === "running",
  );
  const opensExchange = position === "start" || position === "single";

  return (
    <MessagePrimitive.Root
      data-slot="aui_spoken-message-root"
      data-role={role}
      data-voice-run={position}
      className={cn(
        "aui-spoken-message bg-muted/40 mx-2 px-3 py-1.5 [contain-intrinsic-size:auto_48px] [content-visibility:auto]",
        position === "single" && "rounded-xl py-2",
        position === "start" && "rounded-t-xl pt-2",
        position === "middle" && "-mt-6",
        position === "end" && "-mt-6 rounded-b-xl pb-2",
      )}
    >
      {opensExchange && (
        <div
          data-slot="aui_spoken-exchange-header"
          className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs"
        >
          <PhoneIcon className="size-3" aria-hidden />
          <span>Voice conversation</span>
        </div>
      )}
      <div
        data-slot="aui_spoken-message-content"
        className="text-foreground flex items-start gap-2 text-sm leading-relaxed"
      >
        <span className="text-muted-foreground mt-1 shrink-0" aria-hidden>
          {role === "user" ? (
            <MicIcon className="size-3.5" />
          ) : (
            <AudioLinesIcon className="size-3.5" />
          )}
        </span>
        <span className="sr-only">{role === "user" ? "You said" : "Assistant said"}</span>
        <div className="min-w-0 flex-1 wrap-break-word">
          <MessagePrimitive.Parts components={{ Text: SpokenText }} />
          {isSpeaking && (
            <span
              data-slot="aui_spoken-message-indicator"
              role="status"
              className="text-muted-foreground ms-1 animate-pulse font-sans motion-reduce:animate-none"
              aria-label="Assistant is speaking"
            >
              ●
            </span>
          )}
        </div>
        <div className="aui-spoken-action-bar-wrapper size-6 shrink-0">
          <SpokenActionBar />
        </div>
      </div>
    </MessagePrimitive.Root>
  );
};

const SpokenActionBar: FC = () => {
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="always"
      className="aui-spoken-action-bar text-muted-foreground flex shrink-0 gap-1"
    >
      <ActionBarPrimitive.Copy asChild>
        <TooltipIconButton tooltip="Copy message" className="size-6">
          <AuiIf condition={(s) => s.message.isCopied}>
            <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out motion-reduce:animate-none" />
          </AuiIf>
          <AuiIf condition={(s) => !s.message.isCopied}>
            <CopyIcon className="animate-in zoom-in-75 fade-in duration-150 motion-reduce:animate-none" />
          </AuiIf>
        </TooltipIconButton>
      </ActionBarPrimitive.Copy>
    </ActionBarPrimitive.Root>
  );
};

const FOCUSABLE_SELECTOR =
  "a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']):not([disabled])";

const nextFocusable = (start: Element) => {
  for (let element = start.nextElementSibling; element; element = element.nextElementSibling) {
    const target = element.matches(FOCUSABLE_SELECTOR)
      ? element
      : element.querySelector(FOCUSABLE_SELECTOR);
    if (target instanceof HTMLElement) return target;
  }
  return null;
};

const ThreadLoadEarlier: FC = () => {
  const visible = useAuiState((s) => s.thread.hasEarlier || s.thread.isLoadingEarlier);
  const loading = useAuiState((s) => s.thread.isLoadingEarlier);
  const slotRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<Element | null>(null);

  // The last page removes the button; a keyboard user on it continues from the
  // next control in tab order rather than from the document body.
  useLayoutEffect(() => {
    const focused = focusedRef.current;
    const slot = slotRef.current;
    if (visible || !focused || focused.isConnected || !slot) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    nextFocusable(slot)?.focus();
  }, [visible]);

  return (
    <div
      ref={slotRef}
      className="contents"
      onFocus={(event) => {
        focusedRef.current = event.target;
      }}
    >
      <span role="status" className="sr-only">
        {loading ? "Loading earlier messages" : ""}
      </span>
      {visible && (
        <ThreadPrimitive.LoadEarlier asChild>
          <Button
            variant="ghost"
            size="sm"
            data-slot="aui_thread-load-earlier"
            className="aui-thread-load-earlier text-muted-foreground mb-6 self-center rounded-full"
          >
            <span className={cn(loading && "shimmer motion-reduce:animate-none")}>
              {loading ? "Loading earlier messages" : "Load earlier messages"}
            </span>
          </Button>
        </ThreadPrimitive.LoadEarlier>
      )}
    </div>
  );
};

const ThreadScrollToBottom: FC = () => {
  return (
    <ThreadPrimitive.ScrollToBottom asChild>
      <TooltipIconButton
        tooltip="Scroll to bottom"
        variant="outline"
        className="aui-thread-scroll-to-bottom dark:border-border dark:bg-background dark:hover:bg-accent absolute -top-12 z-10 self-center rounded-full p-4 disabled:invisible"
      >
        <ArrowDownIcon />
      </TooltipIconButton>
    </ThreadPrimitive.ScrollToBottom>
  );
};

const ThreadWelcome: FC = () => {
  return (
    <div className="aui-thread-welcome-root mb-6 flex flex-col px-2">
      <p className="aui-thread-welcome-message-inner fade-in slide-in-from-bottom-1 animate-in fill-mode-both text-2xl font-medium tracking-tight duration-200 motion-reduce:animate-none">
        How can I help you today?
      </p>
    </div>
  );
};

const ThreadSuggestions: FC = () => {
  // Fades out rather than unmounting while the owner types, so the centred composer stays put.
  const typing = useAuiState((s) => !s.composer.isEmpty);
  return (
    <div
      inert={typing}
      aria-hidden={typing || undefined}
      className={cn(
        "aui-thread-welcome-suggestions cascade flex w-full flex-col transition-opacity duration-200 empty:hidden motion-reduce:transition-none",
        typing && "pointer-events-none opacity-0",
      )}
    >
      <ThreadPrimitive.Suggestions>{() => <ThreadSuggestionItem />}</ThreadPrimitive.Suggestions>
    </div>
  );
};

const ThreadSuggestionItem: FC = () => {
  const { SuggestionIcon } = useContext(ThreadComponentsContext);
  const custom = useAuiState((s) => s.suggestion.custom) as { icon?: string } | undefined;
  return (
    <div className="aui-thread-welcome-suggestion-display">
      <SuggestionPrimitive.Trigger send={false} clearComposer asChild>
        <button
          type="button"
          onClick={focusComposerEnd}
          className="aui-thread-welcome-suggestion group hover:bg-foreground/[0.04] focus-visible:ring-ring/50 flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start text-sm transition-colors outline-none focus-visible:ring-1 motion-reduce:transition-none"
        >
          <span
            aria-hidden
            className="text-muted-foreground group-hover:text-brass group-hover:-rotate-6 group-hover:scale-120 ease-spring flex size-4 shrink-0 items-center justify-center transition-all duration-200 motion-reduce:transition-none"
          >
            {SuggestionIcon ? <SuggestionIcon name={custom?.icon} /> : ">"}
          </span>
          <span className="min-w-0 flex-1 truncate">
            <SuggestionPrimitive.Title className="aui-thread-welcome-suggestion-text-1 text-foreground" />{" "}
            <SuggestionPrimitive.Description className="aui-thread-welcome-suggestion-text-2 text-muted-foreground empty:hidden" />
          </span>
        </button>
      </SuggestionPrimitive.Trigger>
    </div>
  );
};

const Composer: FC<{ autoFocus: boolean }> = ({ autoFocus }) => {
  const { ComposerPopovers, composerPlaceholder } = useContext(ThreadComponentsContext);
  const history = unstable_useComposerInputHistory();
  const saveDraft = useComposerDraft();
  return (
    <ComposerPrimitive.TriggerPopoverRoot>
      <ComposerPrimitive.Root className="aui-composer-root relative flex w-full flex-col">
        {ComposerPopovers && <ComposerPopovers />}
        <VisionWarning />
        <ComposerPrimitive.AttachmentDropzone asChild>
          <div
            data-slot="aui_composer-shell"
            className="border-foreground/10 focus-within:border-foreground/25 data-[dragging=true]:border-ring flex w-full cursor-text flex-col gap-2 rounded-(--composer-radius) border bg-(--composer-bg) p-(--composer-padding) transition-[border-color] data-[dragging=true]:border-dashed data-[dragging=true]:bg-[color-mix(in_oklab,var(--color-accent)_50%,var(--color-background))]"
          >
            <ComposerQueue />
            <ComposerAttachments />
            <ComposerPrimitive.Input
              placeholder={composerPlaceholder ?? "Send a message..."}
              className="aui-composer-input caret-primary placeholder:text-muted-foreground/60 max-h-48 min-h-10 w-full resize-none bg-transparent px-2.5 py-1 text-base leading-6 outline-none"
              rows={1}
              autoFocus={autoFocus}
              enterKeyHint="send"
              aria-label="Message input"
              onChange={(e) => saveDraft(e.target.value)}
              {...history}
            />
            <ComposerAction />
          </div>
        </ComposerPrimitive.AttachmentDropzone>
      </ComposerPrimitive.Root>
    </ComposerPrimitive.TriggerPopoverRoot>
  );
};

/**
 * Messages sent while Alfred is answering. Each goes when the answer before it ends; after a
 * stop they wait for the next message. Taking one back puts it in the box to change.
 */
const ComposerQueue: FC = () => {
  const aui = useAui();
  const putBack = (text: string) => {
    if (aui.composer.getState().isEmpty) aui.composer.setText(text);
  };
  return (
    <AuiIf condition={(s) => s.composer.queue.length > 0}>
      <ul aria-label="Waiting to send" className="flex flex-col gap-1">
        <ComposerPrimitive.Queue>
          {({ queueItem }) => (
            <li className="animate-in fade-in slide-in-from-bottom-1 border-border/60 bg-background/60 flex items-center gap-2 rounded-lg border py-1 pr-1 pl-2.5 text-sm duration-200 motion-reduce:animate-none">
              <ClockIcon className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
              <QueueItemPrimitive.Text className="text-muted-foreground min-w-0 flex-1 truncate" />
              <QueueItemPrimitive.Remove asChild>
                <TooltipIconButton
                  tooltip="Take it back"
                  side="top"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-foreground size-6 rounded-full"
                  aria-label="Take it back"
                  onClick={() => putBack(queueItem.prompt)}
                >
                  <XIcon className="size-3.5" />
                </TooltipIconButton>
              </QueueItemPrimitive.Remove>
            </li>
          )}
        </ComposerPrimitive.Queue>
      </ul>
      <AuiIf condition={(s) => !s.thread.isRunning}>
        {/* Fades in late, so it doesn't flash between one waiting message and the next. */}
        <p className="animate-in fade-in fill-mode-both text-muted-foreground px-1 text-xs [animation-delay:400ms] motion-reduce:animate-none">
          You stopped the answer, so these wait. They go with your next message.
        </p>
      </AuiIf>
    </AuiIf>
  );
};

const ComposerAction: FC = () => {
  const { ComposerExtra, TalkButton } = useContext(ThreadComponentsContext);
  // The stop control only cancels the send while no run it could stop is going.
  const isSending = useAuiState(
    (s) =>
      s.composer.submission !== undefined && !(s.thread.isRunning && s.thread.capabilities.cancel),
  );

  const isTalkOffered = useAuiState(
    (s) =>
      s.composer.isEmpty &&
      !s.composer.canCancel &&
      s.composer.dictation == null &&
      !shouldShowComposerResume(s),
  );

  return (
    <div className="aui-composer-action-wrapper relative flex items-center justify-between gap-1.5">
      {ComposerExtra ? (
        <div className="aui-composer-action-start flex min-w-0 items-center gap-1.5">
          <ComposerAddAttachment />
          <ComposerExtra />
        </div>
      ) : (
        <ComposerAddAttachment />
      )}
      <div className="flex shrink-0 items-center gap-1.5">
        <AuiIf condition={(s) => s.thread.capabilities.dictation}>
          <AuiIf condition={(s) => s.composer.dictation == null}>
            <ComposerPrimitive.Dictate asChild>
              <TooltipIconButton
                tooltip="Voice input"
                side="bottom"
                type="button"
                variant="ghost"
                size="icon"
                className="aui-composer-dictate text-muted-foreground hover:text-foreground size-7 rounded-full pointer-coarse:size-9"
                aria-label="Start voice input"
              >
                <MicIcon className="aui-composer-dictate-icon size-4" />
              </TooltipIconButton>
            </ComposerPrimitive.Dictate>
          </AuiIf>
          <AuiIf condition={(s) => s.composer.dictation != null}>
            <ComposerPrimitive.StopDictation asChild>
              <TooltipIconButton
                tooltip="Stop dictation"
                side="bottom"
                type="button"
                variant="ghost"
                size="icon"
                className="aui-composer-stop-dictation text-destructive size-7 rounded-full pointer-coarse:size-9"
                aria-label="Stop voice input"
              >
                <SquareIcon className="aui-composer-stop-dictation-icon size-3.5 animate-pulse fill-current motion-reduce:animate-none" />
              </TooltipIconButton>
            </ComposerPrimitive.StopDictation>
          </AuiIf>
        </AuiIf>
        {TalkButton && isTalkOffered && <TalkButton />}
        <AuiIf
          condition={(s) =>
            !(TalkButton && isTalkOffered) &&
            (!s.composer.canCancel ||
              (s.thread.voice !== undefined && s.composer.submission === undefined) ||
              // While Alfred answers, typing a message brings Send back, to queue it.
              (s.thread.capabilities.queue && !s.composer.isEmpty)) &&
            !shouldShowComposerResume(s)
          }
        >
          <ComposerPrimitive.Send asChild>
            <TooltipIconButton
              tooltip="Send message"
              side="bottom"
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-send size-7 rounded-full pointer-coarse:size-9"
              aria-label="Send message"
            >
              <ArrowUpIcon className="aui-composer-send-icon ease-spring size-4 transition-transform duration-200 [button:hover>&]:-translate-y-0.5 [button:active>&]:-translate-y-1.5" />
            </TooltipIconButton>
          </ComposerPrimitive.Send>
        </AuiIf>
        <AuiIf condition={shouldShowComposerResume}>
          <ComposerPrimitive.Resume asChild>
            <TooltipIconButton
              tooltip="Resume generating"
              side="bottom"
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-resume size-7 rounded-full pointer-coarse:size-9"
              aria-label="Resume generating"
            >
              <PlayIcon className="aui-composer-resume-icon size-4" />
            </TooltipIconButton>
          </ComposerPrimitive.Resume>
        </AuiIf>
        <AuiIf
          condition={(s) =>
            s.composer.canCancel &&
            (s.thread.voice === undefined || s.composer.submission !== undefined)
          }
        >
          <ComposerPrimitive.Cancel asChild>
            <Button
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-cancel size-7 rounded-full pointer-coarse:size-9"
              aria-label={isSending ? "Cancel sending" : "Stop generating"}
            >
              <SquareIcon className="aui-composer-cancel-icon size-3.5 fill-current" />
            </Button>
          </ComposerPrimitive.Cancel>
        </AuiIf>
      </div>
    </div>
  );
};

const MessageError: FC = () => {
  const dropped = useAuiState(
    (s) => s.message.status?.type === "incomplete" && isDropped(s.message.status.error),
  );
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root className="aui-message-error-root group/error border-destructive bg-destructive/10 text-destructive dark:bg-destructive/5 data-[run-state=in-progress]:border-border data-[run-state=in-progress]:bg-muted/40 data-[run-state=in-progress]:text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border p-3 text-sm data-[run-state=stale]:border-amber-500/40 data-[run-state=stale]:bg-amber-500/10 data-[run-state=stale]:text-amber-800 dark:text-red-200 dark:data-[run-state=stale]:bg-amber-500/5 dark:data-[run-state=stale]:text-amber-200">
        <TriangleAlertIcon className="hidden size-4 shrink-0 group-data-[run-state=stale]/error:block" />
        <Loader2Icon className="hidden size-4 shrink-0 animate-spin group-data-[run-state=in-progress]/error:block motion-reduce:animate-none" />
        <ErrorPrimitive.Message className="aui-message-error-message line-clamp-3 min-w-0 flex-1">
          {dropped
            ? "The connection to Alfred dropped before this reply was done, and he isn't writing it any more. Try again."
            : undefined}
        </ErrorPrimitive.Message>
        <ActionBarPrimitive.RefreshRun asChild>
          <Button variant="ghost" size="sm" className="h-7 gap-1.5 disabled:hidden">
            <RefreshCwIcon className="size-3.5" />
            Refresh
          </Button>
        </ActionBarPrimitive.RefreshRun>
        <AuiIf condition={(s) => s.message.isLast && s.thread.runState === "interrupted"}>
          <ActionBarPrimitive.Resume asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 border-amber-500/40 bg-transparent hover:bg-amber-500/15 disabled:hidden dark:border-amber-400/30"
            >
              <PlayIcon className="size-3.5" />
              Resume
            </Button>
          </ActionBarPrimitive.Resume>
        </AuiIf>
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  );
};

const ThreadReplyStatus: FC = () => {
  const runState = useAuiState((s) =>
    s.thread.messages.at(-1)?.role === "user" && !s.thread.isRunning
      ? s.thread.runState
      : undefined,
  );
  if (runState === "in-progress") {
    return (
      <div
        role="status"
        data-reply-state="in-progress"
        className="aui-thread-reply-status border-border bg-muted/40 text-muted-foreground mx-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border p-3 text-sm"
      >
        <Loader2Icon className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
        <span className="min-w-0 flex-1">Generating in another tab…</span>
      </div>
    );
  }
  if (runState === "interrupted") {
    return (
      <div
        role="alert"
        data-reply-state="interrupted"
        className="aui-thread-reply-status mx-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:bg-amber-500/5 dark:text-amber-200"
      >
        <TriangleAlertIcon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">This response was interrupted before it finished.</span>
        <ThreadPrimitive.Resume asChild>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 border-amber-500/40 bg-transparent hover:bg-amber-500/15 disabled:hidden dark:border-amber-400/30"
          >
            <PlayIcon className="size-3.5" />
            Resume
          </Button>
        </ThreadPrimitive.Resume>
      </div>
    );
  }
  return null;
};

const AssistantMessage: FC = () => {
  const {
    Indicator,
    ToolFallback: ToolFallbackComponent = ToolFallback,
    ToolGroup,
    ReasoningGroup,
    TaskGroup: TaskGroupComponent,
    standaloneTool,
  } = useContext(ThreadComponentsContext);
  const groupBy = withStandalone(
    TaskGroupComponent ? taskAwareGroupBy : messageGroupBy,
    standaloneTool,
  );
  // Some models think even with the Think switch off; say so rather than look broken.
  const thoughtWithThinkOff = useAuiState(
    (s) => (s.message.metadata.custom as { think?: boolean } | undefined)?.think === false,
  );

  const ACTION_BAR_PT = "pt-1.5";
  // Keep the action bar inside the contained root's paint box, then cancel its reserved space in flow.
  const ACTION_BAR_HEIGHT = `min-h-7.5 ${ACTION_BAR_PT}`;

  // While the server writes this reply without this page (after a reload), the notice under the
  // chat shows it as it comes; the copy saved part way would only repeat it.
  const isLastMessage = useAuiState((s) => s.message.isLast);
  const writingElsewhere = useWritingElsewhere();
  if (isLastMessage && writingElsewhere) return null;

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      className="group/message fade-in slide-in-from-bottom-1 animate-in relative -mb-7.5 pb-7.5 duration-150 [contain-intrinsic-size:auto_200px] [content-visibility:auto] motion-reduce:animate-none"
    >
      <span className="sr-only">Alfred said:</span>
      <div
        data-slot="aui_assistant-message-content"
        className="text-foreground px-2 leading-relaxed wrap-break-word"
      >
        <MessagePrimitive.GroupedParts groupBy={groupBy}>
          {({ part, children }) => {
            switch (part.type) {
              case "group-chainOfThought":
                return <div data-slot="aui_chain-of-thought">{children}</div>;
              case "group-task":
                return TaskGroupComponent ? <TaskGroupComponent group={part} /> : null;
              case "group-tool":
                if (ToolGroup) {
                  return <ToolGroup group={part}>{children}</ToolGroup>;
                }
                return <DefaultToolGroup group={part}>{children}</DefaultToolGroup>;
              case "group-reasoning": {
                if (ReasoningGroup) {
                  return <ReasoningGroup group={part}>{children}</ReasoningGroup>;
                }
                const running = part.status.type === "running";
                return (
                  <ReasoningRoot streaming={running}>
                    <ReasoningTrigger
                      active={running}
                      duration={reasoningDuration(part.timing)}
                      label={
                        thoughtWithThinkOff
                          ? "Reasoning (this model thinks even with Think off)"
                          : undefined
                      }
                    />
                    <ReasoningContent aria-busy={running}>
                      <ReasoningText>{children}</ReasoningText>
                    </ReasoningContent>
                  </ReasoningRoot>
                );
              }
              case "text":
                return <MarkdownText />;
              case "reasoning":
                return <Reasoning {...part} />;
              case "tool-call":
                return part.toolUI ?? <ToolFallbackComponent {...part} />;
              case "data":
                return part.dataRendererUI;
              case "file":
                return (
                  <div data-slot="aui_assistant-message-file" className="py-1">
                    <MessageFile {...part} />
                  </div>
                );
              case "image":
                return (
                  <div data-slot="aui_assistant-message-image" className="py-1">
                    <MessageImage {...part} />
                  </div>
                );
              case "indicator":
                return Indicator ? (
                  <Indicator />
                ) : (
                  <span
                    data-slot="aui_assistant-message-indicator"
                    className="animate-pulse font-sans motion-reduce:animate-none"
                    aria-label="Assistant is working"
                  >
                    {"●"}
                  </span>
                );
              default:
                return null;
            }
          }}
        </MessagePrimitive.GroupedParts>
        <MessageSources />
        <MessageError />
      </div>

      <div
        data-slot="aui_assistant-message-footer"
        className={cn("ms-2 flex items-center", ACTION_BAR_HEIGHT)}
      >
        <AuiIf condition={isStoppedReply}>
          <span className="text-muted-foreground me-2 text-xs">Stopped</span>
        </AuiIf>
        <CutOff />
        <AuiIf condition={isThoughtOnly}>
          <span className="text-muted-foreground me-2 text-xs">No answer came back</span>
        </AuiIf>
        <BranchPicker />
        <AssistantActionBar />
      </div>
    </MessagePrimitive.Root>
  );
};

/** Stopped with the stop button: "cancelled" while the page is open, `stopped` once saved. */
const isStoppedReply = (s: AssistantState) =>
  (s.message.status?.type === "incomplete" && s.message.status.reason === "cancelled") ||
  (s.message.metadata.custom as { stopped?: boolean } | undefined)?.stopped === true;

/**
 * Under a reply that ended part way, as when Ollama stopped or Alfred restarted. While the page is
 * open its error says so; this is for when it's opened again.
 */
const CutOff: FC = () => {
  const isCut = useAuiState((s) => {
    const { modelId, durationMs, finishReason, stopped } = (s.message.metadata.custom ??
      {}) as AlfredMessageMetadata;
    const isWhole = durationMs && finishReason !== "error";
    return Boolean(s.message.status?.type === "complete" && modelId && !isWhole && !stopped);
  });
  const writingElsewhere = useWritingElsewhere();
  if (!isCut || writingElsewhere) return null;
  return (
    <span className="text-rose me-2 text-xs">
      This answer was cut off. Try again to have all of it.
    </span>
  );
};

/** A finished reply with reasoning and nothing after it: small models do this now and then. */
const isThoughtOnly = (s: AssistantState) =>
  s.message.status?.type === "complete" &&
  s.message.parts.length > 0 &&
  s.message.parts.every((part) => part.type === "reasoning");

// Earlier messages keep their actions in the page, so the keyboard can reach them, but show them
// only on hover or focus; the latest message always shows its own.
const EARLIER_ACTIONS =
  "opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100";

const AssistantActionBar: FC = () => {
  const { MessageFooterExtra } = useContext(ThreadComponentsContext);
  const isLast = useAuiState((s) => s.message.isLast);
  // Nothing to copy, rate or read aloud in a reply that has no parts, but it can be tried again,
  // once it's done.
  const empty = useAuiState((s) => s.message.parts.length === 0);
  const writingElsewhere = useWritingElsewhere();
  if (empty) {
    if (writingElsewhere) return null;
    return (
      <ActionBarPrimitive.Root
        hideWhenRunning
        autohide="never"
        className="text-muted-foreground flex"
      >
        <ActionBarPrimitive.Reload asChild>
          <TooltipIconButton tooltip="Try again">
            <RefreshCwIcon />
          </TooltipIconButton>
        </ActionBarPrimitive.Reload>
      </ActionBarPrimitive.Root>
    );
  }
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="never"
      className={cn(
        EARLIER_ACTIONS,
        "aui-assistant-action-bar-root text-muted-foreground animate-in fade-in col-start-3 row-start-2 -ms-1 flex gap-1 duration-200 motion-reduce:animate-none",
        isLast && "opacity-100",
      )}
    >
      <ActionBarPrimitive.Copy asChild>
        <TooltipIconButton tooltip="Copy reply">
          <AuiIf condition={(s) => s.message.isCopied}>
            <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out motion-reduce:animate-none" />
          </AuiIf>
          <AuiIf condition={(s) => !s.message.isCopied}>
            <CopyIcon className="animate-in zoom-in-75 fade-in duration-150 motion-reduce:animate-none" />
          </AuiIf>
        </TooltipIconButton>
      </ActionBarPrimitive.Copy>
      <AuiIf condition={(s) => s.thread.capabilities.feedback}>
        <ActionBarPrimitive.FeedbackPositive asChild>
          <TooltipIconButton
            tooltip="Helpful"
            className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground"
          >
            <ThumbsUpIcon />
          </TooltipIconButton>
        </ActionBarPrimitive.FeedbackPositive>
        <ActionBarPrimitive.FeedbackNegative asChild>
          <TooltipIconButton
            tooltip="Not helpful"
            className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground"
          >
            <ThumbsDownIcon />
          </TooltipIconButton>
        </ActionBarPrimitive.FeedbackNegative>
      </AuiIf>
      <AuiIf condition={(s) => s.thread.capabilities.speech}>
        <AuiIf condition={(s) => s.message.speech == null}>
          <ActionBarPrimitive.Speak asChild>
            <TooltipIconButton tooltip="Read aloud">
              <Volume2Icon />
            </TooltipIconButton>
          </ActionBarPrimitive.Speak>
        </AuiIf>
        <AuiIf condition={(s) => s.message.speech != null}>
          <ActionBarPrimitive.StopSpeaking asChild>
            <TooltipIconButton tooltip="Stop reading" className="text-brass">
              <SquareIcon className="size-3.5 animate-pulse fill-current motion-reduce:animate-none" />
            </TooltipIconButton>
          </ActionBarPrimitive.StopSpeaking>
        </AuiIf>
      </AuiIf>
      <ActionBarPrimitive.Reload asChild>
        <TooltipIconButton tooltip="Try again">
          <RefreshCwIcon />
        </TooltipIconButton>
      </ActionBarPrimitive.Reload>
      <ActionBarMorePrimitive.Root>
        <ActionBarMorePrimitive.Trigger asChild>
          <TooltipIconButton tooltip="More" className="data-[state=open]:bg-accent">
            <MoreHorizontalIcon />
          </TooltipIconButton>
        </ActionBarMorePrimitive.Trigger>
        <ActionBarMorePrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          className="aui-action-bar-more-content bg-popover text-popover-foreground data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:animate-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] overflow-hidden rounded-xl border p-1.5 motion-reduce:data-[state=closed]:animate-none motion-reduce:data-[state=open]:animate-none"
        >
          <ActionBarPrimitive.ExportMarkdown asChild>
            <ActionBarMorePrimitive.Item className="aui-action-bar-more-item hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none">
              <DownloadIcon className="size-4" />
              Export as Markdown
            </ActionBarMorePrimitive.Item>
          </ActionBarPrimitive.ExportMarkdown>
        </ActionBarMorePrimitive.Content>
      </ActionBarMorePrimitive.Root>
      {MessageFooterExtra && <MessageFooterExtra />}
    </ActionBarPrimitive.Root>
  );
};

const MessageFile: FileMessagePartComponent = (part) => {
  const image =
    typeof part.mimeType === "string" &&
    typeof part.data === "string" &&
    part.mimeType.toLowerCase().startsWith("image/")
      ? getFileHref(part.data, part.mimeType, part.sourceType)
      : null;
  if (!image) return <File {...part} />;
  return (
    <MessageImage
      type="image"
      image={image}
      status={part.status}
      {...(typeof part.filename === "string" && { filename: part.filename })}
    />
  );
};

const UserFilePart: FileMessagePartComponent = (part) => (
  <div data-slot="aui_user-message-file" className="py-1">
    <MessageFile {...part} />
  </div>
);

const UserImagePart: ImageMessagePartComponent = (part) => (
  <div data-slot="aui_user-message-image" className="py-1">
    <MessageImage {...part} />
  </div>
);

const JUST_NOW_MS = 4000;

const UserMessage: FC = () => {
  const createdAt = useAuiState((s) => s.message.createdAt);
  // Only one that's sent now springs from the box, not the ones of a chat that's opened.
  const [isNew] = useState(() => Date.now() - Number(createdAt) < JUST_NOW_MS);
  return (
    <MessagePrimitive.Root
      data-slot="aui_user-message-root"
      className={cn(
        "group/message grid auto-rows-auto grid-cols-[minmax(72px,1fr)_auto] content-start gap-y-2 px-2 [contain-intrinsic-size:auto_200px] [content-visibility:auto] [&:where(>*)]:col-start-2",
        isNew
          ? "message-sent"
          : "fade-in slide-in-from-bottom-1 animate-in duration-150 motion-reduce:animate-none",
      )}
      data-role="user"
    >
      <span className="sr-only">You said:</span>
      <UserMessageAttachments />

      <div className="aui-user-message-content-wrapper relative col-start-2 min-w-0">
        <div className="aui-user-message-content peer bg-muted text-foreground rounded-(--composer-radius) px-4 py-2 wrap-break-word empty:hidden">
          <MessagePrimitive.Parts components={{ File: UserFilePart, Image: UserImagePart }} />
        </div>
        <div className="aui-user-action-bar-wrapper absolute start-0 top-1/2 -translate-x-full -translate-y-1/2 pe-2 peer-empty:hidden rtl:translate-x-full">
          <UserActionBar />
        </div>
      </div>

      <BranchPicker
        data-slot="aui_user-branch-picker"
        className="col-span-full col-start-1 -me-1 justify-end"
      />
    </MessagePrimitive.Root>
  );
};

const UserActionBar: FC = () => {
  const isLast = useAuiState((s) => s.message.isLast);
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="never"
      className={cn(
        EARLIER_ACTIONS,
        "aui-user-action-bar-root flex flex-col items-end",
        isLast && "opacity-100",
      )}
    >
      <ActionBarPrimitive.Edit asChild>
        <TooltipIconButton tooltip="Edit" className="aui-user-action-edit">
          <PencilIcon />
        </TooltipIconButton>
      </ActionBarPrimitive.Edit>
    </ActionBarPrimitive.Root>
  );
};

const EditComposer: FC = () => {
  return (
    <MessagePrimitive.Root
      data-slot="aui_edit-composer-wrapper"
      className="flex flex-col px-2 [contain-intrinsic-size:auto_200px] [content-visibility:auto]"
    >
      <ComposerPrimitive.Root className="aui-edit-composer-root border-foreground/10 focus-within:border-foreground/25 ms-auto flex w-full max-w-[85%] cursor-text flex-col rounded-(--composer-radius) border bg-(--composer-bg) transition-[border-color]">
        <ComposerPrimitive.Input
          className="aui-edit-composer-input text-foreground min-h-14 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-base outline-none"
          autoFocus
        />
        <div className="aui-edit-composer-footer mx-2.5 mb-2.5 flex items-center gap-1.5 self-end">
          <ComposerPrimitive.Cancel asChild>
            <Button variant="ghost" size="sm" className="h-8 px-3">
              Cancel
            </Button>
          </ComposerPrimitive.Cancel>
          <ComposerPrimitive.Send asChild>
            <Button size="sm" className="h-8 px-3">
              Update
            </Button>
          </ComposerPrimitive.Send>
        </div>
      </ComposerPrimitive.Root>
    </MessagePrimitive.Root>
  );
};

const BranchPicker: FC<BranchPickerPrimitive.Root.Props> = ({ className, ...rest }) => {
  return (
    <BranchPickerPrimitive.Root
      hideWhenSingleBranch
      className={cn(
        "aui-branch-picker-root text-muted-foreground -ms-2 me-2 inline-flex items-center text-xs",
        className,
      )}
      {...rest}
    >
      <BranchPickerPrimitive.Previous asChild>
        <TooltipIconButton tooltip="Previous">
          <ChevronLeftIcon />
        </TooltipIconButton>
      </BranchPickerPrimitive.Previous>
      <span className="aui-branch-picker-state font-medium">
        <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
      </span>
      <BranchPickerPrimitive.Next asChild>
        <TooltipIconButton tooltip="Next">
          <ChevronRightIcon />
        </TooltipIconButton>
      </BranchPickerPrimitive.Next>
    </BranchPickerPrimitive.Root>
  );
};
