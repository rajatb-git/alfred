import { useAui, useAuiState } from "@assistant-ui/react";
import {
  BellIcon,
  BookmarkIcon,
  BookOpenTextIcon,
  CalendarClockIcon,
  CheckIcon,
  CpuIcon,
  FileTextIcon,
  InfoIcon,
  KeyRoundIcon,
  LogOutIcon,
  LuggageIcon,
  MailQuestionIcon,
  MessageSquareIcon,
  MoonIcon,
  PackageIcon,
  PaletteIcon,
  PanelLeftIcon,
  PlugIcon,
  ReceiptTextIcon,
  ServerIcon,
  SquareIcon,
  SquarePenIcon,
  SunIcon,
  SunriseIcon,
  TextCursorInputIcon,
  Undo2Icon,
  UserRoundIcon,
  WalletIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { signOut } from "@/features/auth/useAuth";
import { useChatSearch } from "@/features/chats/search";
import { modelFacts, modelLabel } from "@/features/models/format";
import { useCurrentModel, useModels } from "@/features/models/useModels";
import { openSettings } from "@/features/settings/route";
import { closeTrips, openBrief, openTrips } from "@/features/trips/route";
import { useAppearance, useAppearanceStore } from "@/stores/appearance";
import { useChatSettings } from "@/stores/chat-settings";
import { focusComposer, useUi } from "@/stores/ui";
import { formatShortcut, paletteFilter, type ShortcutId } from "./shortcuts";

/** How many chats the palette lists before the owner types. */
const RECENT = 8;

function Keys({ id }: { id: ShortcutId }) {
  return <CommandShortcut className="tracking-normal">{formatShortcut(id)}</CommandShortcut>;
}

/** ⌘K: jump to a chat, start one, switch model or theme, open settings. */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPaletteOpen);
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const aui = useAui();
  const threadIds = useAuiState((s) => s.threads.threadIds);
  const threadItems = useAuiState((s) => s.threads.threadItems);
  const currentThread = useAuiState((s) => s.threads.mainThreadId);
  const running = useAuiState((s) => s.thread.isRunning);
  const { data: models } = useModels();
  const currentModel = useCurrentModel();
  const setModelId = useChatSettings((s) => s.setModelId);
  const { resolved } = useAppearance();
  const setTheme = useAppearanceStore((s) => s.setTheme);

  // Run after the dialog closes, so focus lands where the action wants it.
  const [query, setQuery] = useState("");
  const snippets = useChatSearch(query);
  const chats = useMemo(() => {
    const byId = new Map(threadItems.map((t) => [t.id, t]));
    return threadIds.map((id) => {
      const title = byId.get(id)?.title || "New chat";
      return { id, title, snippet: snippets.get(byId.get(id)?.remoteId ?? "") };
    });
  }, [threadIds, threadItems, snippets]);
  const run = (action: () => void) => {
    setOpen(false);
    setQuery("");
    window.setTimeout(action, 0);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <DialogContent
        className="top-[18%] translate-y-0 overflow-hidden p-0 sm:max-w-xl"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">Search chats and commands</DialogTitle>
        <DialogDescription className="sr-only">
          Type to find a chat, a model or a setting. Enter opens it.
        </DialogDescription>
        <Command
          loop
          filter={paletteFilter}
          className="bg-transparent [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs"
        >
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Find a chat, a model or a setting"
            aria-label="Find a chat, a model or a setting"
            className="h-12 text-base"
          />
          <CommandList className="max-h-[60vh] p-1.5">
            <CommandEmpty>Nothing matches that. Try another word from the chat.</CommandEmpty>
            <CommandGroup heading="Chat">
              <CommandItem
                value="new chat"
                onSelect={() =>
                  run(() => {
                    closeTrips();
                    void aui.threads.switchToNewThread();
                  })
                }
              >
                <SquarePenIcon />
                New chat
                <Keys id="new-chat" />
              </CommandItem>
              <CommandItem value="go to the message box write" onSelect={() => run(focusComposer)}>
                <TextCursorInputIcon />
                Go to the message box
                <Keys id="focus" />
              </CommandItem>
              {running && (
                <CommandItem
                  value="stop the reply"
                  onSelect={() => run(() => aui.thread.cancelRun())}
                >
                  <SquareIcon />
                  Stop the reply
                  <Keys id="stop" />
                </CommandItem>
              )}
              <CommandItem value="show or hide chats sidebar" onSelect={() => run(toggleSidebar)}>
                <PanelLeftIcon />
                Show or hide chats
                <Keys id="sidebar" />
              </CommandItem>
            </CommandGroup>

            {chats.length > 0 && (
              <CommandGroup heading="Chats">
                {/* Only the most recent show before typing; any can be found by what it says. */}
                {(query ? chats : chats.slice(0, RECENT)).map((chat) => (
                  <CommandItem
                    // The line that matched arrives after the typing, and cmdk only filters
                    // again when an item mounts, so it mounts afresh with it. The value stays
                    // the same, so the highlighted chat stays highlighted and Enter opens it.
                    key={`${chat.id} ${chat.snippet ?? ""}`}
                    value={`chat ${chat.id}`}
                    keywords={[chat.title, chat.snippet ?? ""]}
                    onSelect={() => run(() => aui.threads.switchToThread(chat.id))}
                  >
                    <MessageSquareIcon />
                    <span className="min-w-0">
                      <span className="block truncate">{chat.title}</span>
                      {chat.snippet && chat.snippet !== chat.title && (
                        <span className="text-muted-foreground block truncate text-xs">
                          {chat.snippet}
                        </span>
                      )}
                    </span>
                    {chat.id === currentThread && (
                      <span className="text-muted-foreground ms-auto text-xs">Open now</span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {models?.reachable && models.models.length > 1 && (
              <CommandGroup heading="Model">
                {models.models.map((model) => (
                  <CommandItem
                    key={model.id}
                    value={`model ${model.id}`}
                    keywords={[model.name, "model", "use"]}
                    onSelect={() =>
                      run(() => setModelId(model.id === models.defaultModelId ? null : model.id))
                    }
                  >
                    <CpuIcon />
                    <span className="truncate">Use {modelLabel(model)}</span>
                    <span className="text-muted-foreground truncate text-xs">
                      {modelFacts(model)}
                    </span>
                    {model.id === currentModel?.id && <CheckIcon className="text-brass ms-auto" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            <CommandGroup heading="Settings">
              <CommandItem
                value="accounts google gmail icloud calendar drive settings"
                onSelect={() => run(() => openSettings("accounts"))}
              >
                <UserRoundIcon />
                Accounts
                <Keys id="settings" />
              </CommandItem>
              <CommandItem
                value="connections home assistant proxmox mcp settings"
                onSelect={() => run(() => openSettings("connections"))}
              >
                <PlugIcon />
                Connections
              </CommandItem>
              <CommandItem
                value="notifications alerts mqtt broker frigate portfolio phone push settings"
                onSelect={() => run(() => openSettings("notifications"))}
              >
                <BellIcon />
                Notifications
              </CommandItem>
              <CommandItem
                value="reminders scheduled prompts schedule routine daily morning brief settings"
                onSelect={() => run(() => openSettings("schedules"))}
              >
                <CalendarClockIcon />
                Reminders and schedules
              </CommandItem>
              <CommandItem
                value="trips travel flights hotels holiday vacation"
                onSelect={() => run(() => openTrips())}
              >
                <LuggageIcon />
                Trips
              </CommandItem>
              <CommandItem value="today day morning brief" onSelect={() => run(openBrief)}>
                <SunriseIcon />
                Today
              </CommandItem>
              <CommandItem
                value="returns send back refund shops settings"
                onSelect={() => run(() => openSettings("returns"))}
              >
                <Undo2Icon />
                Returns
              </CommandItem>
              <CommandItem
                value="tax forms taxes w-2 1099 settings"
                onSelect={() => run(() => openSettings("tax"))}
              >
                <FileTextIcon />
                Tax forms
              </CommandItem>
              <CommandItem
                value="unanswered email replies waiting settings"
                onSelect={() => run(() => openSettings("replies"))}
              >
                <MailQuestionIcon />
                Unanswered email
              </CommandItem>
              <CommandItem
                value="packages parcels deliveries tracking shipping settings"
                onSelect={() => run(() => openSettings("packages"))}
              >
                <PackageIcon />
                Packages
              </CommandItem>
              <CommandItem
                value="bills subscriptions payments due renewals settings"
                onSelect={() => run(() => openSettings("bills"))}
              >
                <ReceiptTextIcon />
                Bills
              </CommandItem>
              <CommandItem
                value="spending budget cards banks plaid money settings"
                onSelect={() => run(() => openSettings("spending"))}
              >
                <WalletIcon />
                Spending
              </CommandItem>
              <CommandItem
                value="manuals upkeep warranty instructions appliances products settings"
                onSelect={() => run(() => openSettings("manuals"))}
              >
                <BookOpenTextIcon />
                Manuals and upkeep
              </CommandItem>
              <CommandItem
                value="models ollama default model context size settings"
                onSelect={() => run(() => openSettings("models"))}
              >
                <CpuIcon />
                Models
              </CommandItem>
              <CommandItem
                value="infrastructure system storage disk memory processor debug mode settings"
                onSelect={() => run(() => openSettings("infrastructure"))}
              >
                <ServerIcon />
                Infrastructure
              </CommandItem>
              <CommandItem
                value="memory facts remember forget settings"
                onSelect={() => run(() => openSettings("memory"))}
              >
                <BookmarkIcon />
                Memory
              </CommandItem>
              <CommandItem
                value="theme light dark appearance"
                onSelect={() => run(() => setTheme(resolved === "dark" ? "light" : "dark"))}
              >
                {resolved === "dark" ? <SunIcon /> : <MoonIcon />}
                {resolved === "dark" ? "Switch to the light theme" : "Switch to the dark theme"}
              </CommandItem>
              <CommandItem
                value="appearance theme motion animations settings"
                onSelect={() => run(() => openSettings("appearance"))}
              >
                <PaletteIcon />
                Appearance
              </CommandItem>
              <CommandItem
                value="sign-in password browsers devices settings"
                onSelect={() => run(() => openSettings("sign-in"))}
              >
                <KeyRoundIcon />
                Password and signed-in browsers
              </CommandItem>
              <CommandItem
                value="about version keyboard shortcuts data backup"
                onSelect={() => run(() => openSettings("about"))}
              >
                <InfoIcon />
                About and shortcuts
              </CommandItem>
              <CommandItem value="sign out log out" onSelect={() => run(signOut)}>
                <LogOutIcon />
                Sign out
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
