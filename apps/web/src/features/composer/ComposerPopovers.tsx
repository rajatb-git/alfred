import {
  ComposerPrimitive,
  type TriggerAdapter,
  type TriggerItem,
  unstable_useMentionAdapter,
  unstable_useTriggerPopoverScopeContext,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import {
  AtSignIcon,
  BookMarkedIcon,
  CalendarDaysIcon,
  HouseIcon,
  InboxIcon,
  type LucideIcon,
  MailIcon,
  PenLineIcon,
  PlugIcon,
  SearchIcon,
  SquarePenIcon,
  TextQuoteIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { type ReactNode, useCallback, useMemo, useRef } from "react";
import { useHomeAssistant, useMcpServers } from "@/features/connections/queries";
import { useGoogleAccounts } from "@/features/tools/google/parts";
import {
  type CommandIcon,
  filterCommands,
  type SlashCommand,
  slashCommands,
  startOfMessageMatcher,
} from "./commands";
import { type MentionItem, mentionFormatter, mentionItems } from "./mentions";

const COMMAND_ICONS: Record<CommandIcon, LucideIcon> = {
  research: SearchIcon,
  inbox: InboxIcon,
  calendar: CalendarDaysIcon,
  draft: PenLineIcon,
  summary: TextQuoteIcon,
  home: HouseIcon,
  memory: BookMarkedIcon,
  new: SquarePenIcon,
};

const MENTION_ICONS: Record<MentionItem["type"], LucideIcon> = {
  account: MailIcon,
  home: HouseIcon,
  server: PlugIcon,
};

/** Puts the caret at the end of the message box, after a command filled it in. */
function focusComposerEnd() {
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLTextAreaElement>("textarea.aui-composer-input");
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}

function PopoverPanel({ label, children }: { label: string; children: ReactNode }) {
  // The popover keeps its children mounted while closed, so the panel checks for itself.
  const { open } = unstable_useTriggerPopoverScopeContext();
  if (!open) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      className="bg-popover/95 absolute right-0 bottom-full left-0 z-20 mb-2 max-h-80 overflow-y-auto rounded-xl border p-1.5 shadow-xl backdrop-blur-xl"
    >
      <p className="text-muted-foreground px-2.5 pt-1 pb-1.5 text-xs">{label}</p>
      {children}
    </motion.div>
  );
}

function ItemRow({
  item,
  index,
  Icon,
  title,
}: {
  item: TriggerItem;
  index: number;
  Icon: LucideIcon;
  title: ReactNode;
}) {
  return (
    <ComposerPrimitive.TriggerPopoverItem
      item={item}
      index={index}
      className="data-[highlighted]:bg-foreground/[0.06] flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start text-sm outline-none"
    >
      <Icon aria-hidden className="text-brass size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {item.description && (
          <span className="text-muted-foreground block truncate text-xs">{item.description}</span>
        )}
      </span>
    </ComposerPrimitive.TriggerPopoverItem>
  );
}

/** `/` for shortcuts at the start of a message, `@` to point Alfred at an account or a house. */
export function ComposerPopovers() {
  const aui = useAui();
  const { data: accounts = [] } = useGoogleAccounts();
  const { data: home = null } = useHomeAssistant();
  const { data: servers = [] } = useMcpServers();
  const hasMessages = useAuiState((s) => s.thread.messages.length > 0);

  const commands = useMemo(
    () => slashCommands({ accounts, home, hasMessages }),
    [accounts, home, hasMessages],
  );
  const run = (command: SlashCommand) => {
    const { run } = command;
    if (run.kind === "new-chat") {
      aui.composer.setText("");
      void aui.threads.switchToNewThread();
      return;
    }
    aui.composer.setText(run.text);
    if (run.kind === "send") aui.composer.send();
    else focusComposerEnd();
  };
  // Our own adapter rather than assistant-ui's slash helper, to rank names above descriptions.
  const slashItems = useMemo<TriggerItem[]>(
    () =>
      commands.map((c) => ({
        id: c.id,
        type: "command",
        label: c.label,
        description: c.description,
      })),
    [commands],
  );
  const slashAdapter = useMemo<TriggerAdapter>(
    () => ({
      categories: () => [],
      categoryItems: () => [],
      search: (query) => {
        const ids = filterCommands(commands, query).map((c) => c.id);
        return ids.flatMap((id) => slashItems.filter((item) => item.id === id));
      },
    }),
    [commands, slashItems],
  );
  const runRef = useRef(run);
  runRef.current = run;
  const onExecute = useCallback(
    (item: TriggerItem) => {
      const command = commands.find((c) => c.id === item.id);
      if (command) runRef.current(command);
    },
    [commands],
  );

  const mentions = useMemo(() => mentionItems(accounts, home, servers), [accounts, home, servers]);
  const formatter = useMemo(() => mentionFormatter(mentions), [mentions]);
  const mention = unstable_useMentionAdapter({
    items: mentions,
    includeModelContextTools: false,
    formatter,
  });

  return (
    <>
      <ComposerPrimitive.TriggerPopover
        char="/"
        matcher={startOfMessageMatcher}
        adapter={slashAdapter}
        aria-label="Shortcuts"
      >
        <ComposerPrimitive.TriggerPopover.Action onExecute={onExecute} removeOnExecute />
        <PopoverPanel label="Shortcuts">
          <ComposerPrimitive.TriggerPopoverItems aria-label="Shortcuts">
            {(items) =>
              items.length ? (
                items.map((item, index) => {
                  const command = commands.find((c) => c.id === item.id);
                  return (
                    <ItemRow
                      key={item.id}
                      item={item}
                      index={index}
                      Icon={command ? COMMAND_ICONS[command.icon] : SearchIcon}
                      title={item.label}
                    />
                  );
                })
              ) : (
                <p className="text-muted-foreground px-2.5 py-2 text-sm">
                  No shortcut by that name. Keep typing to send it as a message.
                </p>
              )
            }
          </ComposerPrimitive.TriggerPopoverItems>
        </PopoverPanel>
      </ComposerPrimitive.TriggerPopover>

      {mentions.length > 0 && (
        <ComposerPrimitive.TriggerPopover char="@" adapter={mention.adapter} aria-label="Mention">
          <ComposerPrimitive.TriggerPopover.Directive {...mention.directive} />
          <PopoverPanel label="Point Alfred at">
            <ComposerPrimitive.TriggerPopoverItems aria-label="Accounts and connections">
              {(items) =>
                items.length ? (
                  items.map((item, index) => (
                    <ItemRow
                      key={`${item.type}:${item.id}`}
                      item={item}
                      index={index}
                      Icon={MENTION_ICONS[item.type as MentionItem["type"]] ?? AtSignIcon}
                      title={item.label}
                    />
                  ))
                ) : (
                  <p className="text-muted-foreground px-2.5 py-2 text-sm">
                    Nothing connected by that name.
                  </p>
                )
              }
            </ComposerPrimitive.TriggerPopoverItems>
          </PopoverPanel>
        </ComposerPrimitive.TriggerPopover>
      )}
    </>
  );
}
