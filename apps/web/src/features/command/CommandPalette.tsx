import type { ReminderRecord, TripsState } from "@alfred/shared";
import { useAui, useAuiState } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import {
  AlarmClockIcon,
  CheckIcon,
  ClapperboardIcon,
  CpuIcon,
  LogOutIcon,
  LuggageIcon,
  MessageSquareIcon,
  MoonIcon,
  PanelLeftIcon,
  SquareIcon,
  SquarePenIcon,
  SunIcon,
  SunriseIcon,
  TextCursorInputIcon,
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
import { PAGES } from "@/features/settings/pages";
import { shortDate } from "@/features/settings/parts";
import { openSettings, SETTINGS_SECTIONS } from "@/features/settings/route";
import { openBrief, openMoney, openShows, openTrips, showChat } from "@/features/trips/route";
import { useBackCloses } from "@/hooks/use-back-closes";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { switchTheme, useAppearance } from "@/stores/appearance";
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
  const archivedIds = useAuiState((s) => s.threads.archivedThreadIds);
  const currentThread = useAuiState((s) => s.threads.mainThreadId);
  const running = useAuiState((s) => s.thread.isRunning);
  const { data: models } = useModels();
  const currentModel = useCurrentModel();
  const setModelId = useChatSettings((s) => s.setModelId);
  const { resolved } = useAppearance();

  const { data: trips } = useQuery({
    queryKey: queryKeys.trips,
    queryFn: () => api<TripsState>("/api/trips"),
    enabled: open,
  });
  const { data: reminders } = useQuery({
    queryKey: queryKeys.reminders,
    queryFn: () => api<ReminderRecord[]>("/api/reminders"),
    enabled: open,
  });

  // Run after the dialog closes, so focus lands where the action wants it.
  const [query, setQuery] = useState("");
  const snippets = useChatSearch(query);
  const chats = useMemo(() => {
    const byId = new Map(threadItems.map((t) => [t.id, t]));
    // Archived ones, which voice chats are too, only once they're looked for.
    const ids = query.trim() ? [...threadIds, ...archivedIds] : threadIds;
    return ids.map((id) => {
      const { title = "New chat", remoteId = "", lastMessageAt } = byId.get(id) ?? {};
      // The same thing is said to him many times, so voice chats need their day.
      const day =
        id.startsWith("voice-") && lastMessageAt && shortDate(lastMessageAt.toISOString());
      return { id, title, snippet: snippets.get(remoteId), day: day || undefined };
    });
  }, [threadIds, archivedIds, threadItems, snippets, query]);
  const run = (action: () => void) => {
    setOpen(false);
    setQuery("");
    window.setTimeout(action, 0);
  };
  useBackCloses(open, () => run(() => {}));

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
          Type to find a chat, a trip, a reminder or a setting. Enter opens it.
        </DialogDescription>
        <Command
          loop
          filter={paletteFilter}
          className="bg-transparent [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs"
        >
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Find a chat, a trip or a setting"
            aria-label="Find a chat, a trip or a setting"
            className="h-12 text-base"
          />
          <CommandList className="max-h-[60vh] p-1.5">
            <CommandEmpty>Nothing matches that. Try another word from the chat.</CommandEmpty>
            <CommandGroup heading="Chat">
              <CommandItem
                value="new chat"
                onSelect={() =>
                  run(() => {
                    showChat();
                    void aui.threads.switchToNewThread();
                  })
                }
              >
                <SquarePenIcon />
                New chat
                <Keys id="new-chat" />
              </CommandItem>
              <CommandItem
                value="go to the message box write"
                onSelect={() =>
                  run(() => {
                    showChat();
                    window.setTimeout(focusComposer, 50);
                  })
                }
              >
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
                    onSelect={() =>
                      run(() => {
                        showChat();
                        void aui.threads.switchToThread(chat.id, { unarchive: !chat.day });
                      })
                    }
                  >
                    <MessageSquareIcon />
                    <span className="min-w-0">
                      <span className="block truncate">{chat.title}</span>
                      {chat.day && (
                        <span className="text-muted-foreground block text-xs">{chat.day}</span>
                      )}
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

            {query.trim() && (trips?.trips.length || reminders?.length) ? (
              <CommandGroup heading="Trips and reminders">
                {trips?.trips.map(({ id, title, destination, bookings }) => (
                  <CommandItem
                    key={id}
                    value={`trip ${id}`}
                    keywords={[title, destination, ...bookings.map((booking) => booking.title)]}
                    onSelect={() => run(() => openTrips(id))}
                  >
                    <LuggageIcon />
                    <span className="truncate">{title}</span>
                  </CommandItem>
                ))}
                {reminders?.map(({ id, text }) => (
                  <CommandItem
                    key={id}
                    value={`reminder ${id}`}
                    keywords={[text, "reminder"]}
                    onSelect={() => run(() => openSettings("schedules"))}
                  >
                    <AlarmClockIcon />
                    <span className="truncate">{text}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}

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
              <CommandItem value="today day morning brief" onSelect={() => run(openBrief)}>
                <SunriseIcon />
                Today
              </CommandItem>
              <CommandItem
                value="money week accounts portfolio spending bills"
                onSelect={() => run(openMoney)}
              >
                <WalletIcon />
                Your week in money
              </CommandItem>
              <CommandItem
                value="trips travel flights hotels holiday vacation"
                onSelect={() => run(() => openTrips())}
              >
                <LuggageIcon />
                Trips
              </CommandItem>
              <CommandItem
                value="what to watch films movies series tv shows watchlist"
                onSelect={() => run(openShows)}
              >
                <ClapperboardIcon />
                What to watch
              </CommandItem>
              <CommandItem
                value="theme light dark appearance"
                onSelect={() => run(() => switchTheme(resolved === "dark" ? "light" : "dark"))}
              >
                {resolved === "dark" ? <SunIcon /> : <MoonIcon />}
                {resolved === "dark" ? "Switch to the light theme" : "Switch to the dark theme"}
              </CommandItem>
              {SETTINGS_SECTIONS.map((id) => {
                const { name, words, Icon } = PAGES[id];
                return (
                  <CommandItem
                    key={id}
                    value={`${name} ${words} settings`}
                    onSelect={() => run(() => openSettings(id))}
                  >
                    <Icon />
                    {name}
                    {id === "accounts" && <Keys id="settings" />}
                  </CommandItem>
                );
              })}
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
