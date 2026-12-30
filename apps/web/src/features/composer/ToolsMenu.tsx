import type { BuiltinToolsetId } from "@alfred/shared";
import {
  AlarmClockIcon,
  BookMarkedIcon,
  BookOpenTextIcon,
  CalculatorIcon,
  CalendarDaysIcon,
  ClapperboardIcon,
  CloudSunIcon,
  ContactIcon,
  FileTextIcon,
  GlobeIcon,
  HouseIcon,
  ListChecksIcon,
  type LucideIcon,
  LuggageIcon,
  MailIcon,
  MailQuestionIcon,
  MapPinIcon,
  PackageIcon,
  PlugIcon,
  ReceiptTextIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  TrophyIcon,
  Undo2Icon,
  WalletIcon,
} from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  useBills,
  useHomeAssistant,
  useMcpServers,
  usePackages,
  useProxmox,
  useReplies,
  useReturns,
  useShows,
  useSpending,
  useTax,
} from "@/features/connections/queries";
import { modelLabel } from "@/features/models/format";
import { useCurrentModel } from "@/features/models/useModels";
import { openSettings } from "@/features/settings/route";
import { useGoogleAccounts } from "@/features/tools/google/parts";
import { cn } from "@/lib/utils";
import { useChatSettings } from "@/stores/chat-settings";

type Row = {
  key: string;
  Icon: LucideIcon;
  name: string;
  description: string;
  on: boolean;
  /** Nothing to switch on yet: the row says what to connect instead. */
  missing?: { label: string; open: () => void };
  toggle: (on: boolean) => void;
};

function ToolRow({ row, disabled }: { row: Row; disabled: boolean }) {
  const id = useId();
  const { Icon } = row;
  return (
    <div className="flex items-center gap-3 rounded-md px-2 py-2">
      <Icon
        aria-hidden
        className={cn(
          "size-4 shrink-0 transition-colors",
          row.on && !row.missing && !disabled ? "text-brass" : "text-muted-foreground",
        )}
      />
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-sm font-medium">
          {row.name}
        </label>
        {row.missing ? (
          <button
            type="button"
            onClick={row.missing.open}
            className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-2"
          >
            {row.missing.label}
          </button>
        ) : (
          <p className="text-muted-foreground truncate text-xs">{row.description}</p>
        )}
      </div>
      <Switch
        id={id}
        checked={row.on && !row.missing}
        disabled={disabled || Boolean(row.missing)}
        onCheckedChange={row.toggle}
      />
    </div>
  );
}

/** What Alfred may reach in this chat: the web, Google, the house, its other services, memory and each MCP server. */
export function ToolsMenu() {
  const toolsets = useChatSettings((s) => s.toolsets);
  const toggleToolset = useChatSettings((s) => s.toggleToolset);
  const mcpOff = useChatSettings((s) => s.mcpOff);
  const toggleMcp = useChatSettings((s) => s.toggleMcp);
  const { data: accounts = [] } = useGoogleAccounts();
  const { data: home } = useHomeAssistant();
  const { data: proxmox } = useProxmox();
  const { data: packages } = usePackages();
  const { data: bills } = useBills();
  const { data: spending } = useSpending();
  const { data: returns } = useReturns();
  const { data: tax } = useTax();
  const { data: replies } = useReplies();
  const { data: shows } = useShows();
  const { data: servers = [] } = useMcpServers();
  const model = useCurrentModel();
  const noTools = model ? !model.capabilities.tools : false;

  const connectGoogle = { label: "Connect a Google account", open: () => openSettings("accounts") };
  const accountCount = accounts.length === 1 ? "1 account" : `${accounts.length} accounts`;
  const builtin = (
    id: BuiltinToolsetId,
    Icon: LucideIcon,
    name: string,
    description: string,
    missing?: Row["missing"],
  ): Row => ({
    key: id,
    Icon,
    name,
    description,
    missing,
    on: toolsets.includes(id),
    toggle: (on) => toggleToolset(id, on),
  });

  const rows: Row[] = [
    builtin("web", GlobeIcon, "Web", "Search and read pages"),
    builtin("weather", CloudSunIcon, "Weather", "Forecasts and US weather alerts"),
    builtin("places", MapPinIcon, "Places", "Places near you, and how long the drive takes"),
    builtin("sums", CalculatorIcon, "Sums", "Sums, conversions and the time elsewhere"),
    builtin("sports", TrophyIcon, "Sports", "Scores and schedules"),
    builtin(
      "gmail",
      MailIcon,
      "Gmail",
      `Read, draft and send mail, ${accountCount}`,
      accounts.length ? undefined : connectGoogle,
    ),
    builtin(
      "calendar",
      CalendarDaysIcon,
      "Calendar",
      `See and change events, ${accountCount}`,
      accounts.length ? undefined : connectGoogle,
    ),
    builtin(
      "contacts",
      ContactIcon,
      "Contacts",
      `People's numbers and addresses, ${accountCount}`,
      accounts.length ? undefined : connectGoogle,
    ),
    builtin(
      "tasks",
      ListChecksIcon,
      "Tasks",
      `Your Google to-dos, ${accountCount}`,
      accounts.length ? undefined : connectGoogle,
    ),
    builtin(
      "drive",
      FileTextIcon,
      "Drive",
      `Search and read your files, ${accountCount}`,
      accounts.length ? undefined : connectGoogle,
    ),
    builtin(
      "home",
      HouseIcon,
      "Home",
      home ? `Your Home Assistant, ${home.name}` : "",
      home
        ? undefined
        : { label: "Connect Home Assistant", open: () => openSettings("connections") },
    ),
    builtin(
      "proxmox",
      ServerIcon,
      "Proxmox",
      "Your server's machines, storage and backups",
      proxmox ? undefined : { label: "Connect Proxmox", open: () => openSettings("connections") },
    ),
    builtin(
      "packages",
      PackageIcon,
      "Packages",
      "What's on its way to you",
      packages?.enabled
        ? undefined
        : { label: "Turn on package tracking", open: () => openSettings("packages") },
    ),
    builtin(
      "bills",
      ReceiptTextIcon,
      "Bills",
      "What's due, and your subscriptions",
      bills?.enabled ? undefined : { label: "Turn on bills", open: () => openSettings("bills") },
    ),
    builtin(
      "spending",
      WalletIcon,
      "Spending",
      "What your cards were used for, and budgets",
      spending?.banks.length
        ? undefined
        : { label: "Connect a card", open: () => openSettings("spending") },
    ),
    builtin(
      "returns",
      Undo2Icon,
      "Returns",
      "What can still go back to a shop",
      returns?.enabled
        ? undefined
        : { label: "Turn on returns", open: () => openSettings("returns") },
    ),
    builtin(
      "tax",
      FileTextIcon,
      "Tax forms",
      "Which are here, and which are missing",
      tax?.enabled ? undefined : { label: "Turn on tax forms", open: () => openSettings("tax") },
    ),
    builtin(
      "replies",
      MailQuestionIcon,
      "Unanswered email",
      "Who's waiting for an answer",
      replies?.enabled
        ? undefined
        : { label: "Turn on unanswered email", open: () => openSettings("replies") },
    ),
    builtin("manuals", BookOpenTextIcon, "Manuals", "How to use and look after your things"),
    builtin("reminders", AlarmClockIcon, "Reminders", "Once, or as often as you like"),
    builtin("trips", LuggageIcon, "Trips", "Bookings, plans and trip pages"),
    builtin(
      "shows",
      ClapperboardIcon,
      "Films and series",
      "What you watch, and what's next",
      shows?.connected
        ? undefined
        : { label: "Add a TMDB key", open: () => openSettings("connections") },
    ),
    builtin("memory", BookMarkedIcon, "Memory", "Remember what you tell it"),
    ...servers
      .filter((s) => s.enabled)
      .map<Row>((s) => ({
        key: s.id,
        Icon: PlugIcon,
        name: s.name,
        description: "Connected server",
        on: !mcpOff.includes(s.id),
        toggle: (on) => toggleMcp(s.id, on),
      })),
  ];
  const onCount = rows.filter((r) => r.on && !r.missing).length;
  const summary = noTools ? "Tools off for this model" : `${onCount} of ${rows.length} tools on`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Tools: ${summary}`}
          title={summary}
          className="text-muted-foreground hover:text-foreground h-7 pointer-coarse:h-9 gap-1.5 rounded-full px-2.5 text-[13px] font-normal"
        >
          <SlidersHorizontalIcon aria-hidden className="size-3.5" />
          <span className="hidden sm:inline">Tools</span>
          {!noTools && onCount < rows.length && (
            <span className="text-xs tabular-nums opacity-70">
              {onCount}/{rows.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        sideOffset={10}
        className="max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto p-1.5"
      >
        <p className="text-muted-foreground px-2 pt-1.5 pb-1 text-xs">
          {noTools && model
            ? `${modelLabel(model)} can't use tools. Pick a model with the wrench mark to search, read mail or run the house.`
            : "What Alfred may use in this chat"}
        </p>
        {rows.map((row) => (
          <ToolRow key={row.key} row={row} disabled={noTools} />
        ))}
        <div className="mt-1 border-t pt-1">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground w-full justify-start font-normal"
            onClick={() => openSettings("connections")}
          >
            <PlugIcon />
            Manage connections
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
