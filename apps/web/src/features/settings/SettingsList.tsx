import type {
  MailWatch,
  ManualRecord,
  MemoryFact,
  ReminderRecord,
  ScheduleRecord,
} from "@alfred/shared";
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon, SearchIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  useBills,
  useHabits,
  useHomeAssistant,
  useHomeStatus,
  useMcpServers,
  usePackages,
  useProxmox,
  useReplies,
  useReturns,
  useSpending,
  useTax,
} from "@/features/connections/queries";
import { modelLabel } from "@/features/models/format";
import { useModels } from "@/features/models/useModels";
import { useGoogleAccounts } from "@/features/tools/google/parts";
import { dollars } from "@/features/tools/spending/SpendingCards";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { useAppearance } from "@/stores/appearance";
import { GROUPS, PAGES } from "./pages";
import { openSettings, type SettingsRoute, type SettingsSection } from "./route";

const count = (n: number, one: string, many = `${one}s`) => `${n || "No"} ${n === 1 ? one : many}`;

/** How each page stands, in a few words. */
function useStatuses(): Partial<Record<SettingsSection, string>> {
  const accounts = useGoogleAccounts().data;
  const home = useHomeAssistant().data;
  const homeStatus = useHomeStatus(Boolean(home)).data;
  const proxmox = useProxmox().data;
  const servers = useMcpServers().data;
  const packages = usePackages().data;
  const bills = useBills().data;
  const spending = useSpending().data;
  const returns = useReturns().data;
  const tax = useTax().data;
  const replies = useReplies().data;
  const habits = useHabits().data;
  const models = useModels().data;
  const { resolved } = useAppearance();
  const push = useQuery({
    queryKey: ["push"],
    queryFn: () => api<{ devices: number }>("/api/push"),
  }).data;
  const reminders = useQuery({
    queryKey: queryKeys.reminders,
    queryFn: () => api<ReminderRecord[]>("/api/reminders"),
  }).data;
  const schedules = useQuery({
    queryKey: queryKeys.schedules,
    queryFn: () => api<ScheduleRecord[]>("/api/schedules"),
  }).data;
  const manuals = useQuery({
    queryKey: queryKeys.manuals,
    queryFn: () => api<ManualRecord[]>("/api/manuals"),
  }).data;
  const facts = useQuery({
    queryKey: queryKeys.memory,
    queryFn: () => api<MemoryFact[]>("/api/memory"),
  }).data;

  const connected = [
    home && "Home Assistant",
    proxmox && "Proxmox",
    ...(servers ?? []).map((s) => s.name),
  ];
  const names = connected.filter(Boolean);
  const signedOut = accounts?.filter(({ status }) => status !== "ok").length;
  const onTheWay = packages?.packages.filter(({ status }) => status !== "delivered").length ?? 0;
  const due = bills?.bills.filter(
    ({ kind, status }) => kind === "bill" && (status === "due" || status === "failed"),
  );
  /** "Nothing due" isn't so before the first look at the mail is done. */
  const found = (watch: MailWatch, words: string) => {
    if (!watch.enabled) return "Off";
    return watch.checkedAt ? words : "Reading your email";
  };
  const waiting = replies?.waiting.filter(({ on }) => on === "me").length ?? 0;
  const model = models?.models.find(({ id }) => id === models.defaultModelId);
  return {
    accounts:
      accounts &&
      (signedOut
        ? `${signedOut} of ${count(accounts.length, "Google account")} signed out`
        : count(accounts.length, "Google account")),
    connections:
      servers &&
      (homeStatus?.ok === false
        ? "Home Assistant doesn't answer"
        : names.join(", ") || "Nothing connected"),
    notifications: push && (push.devices ? `On, on ${count(push.devices, "device")}` : "Off"),
    replies: replies && found(replies, `${waiting || "Nobody"} waiting for you`),
    schedules:
      reminders &&
      schedules &&
      `${count(reminders.length, "reminder")}, ${count(schedules.length, "scheduled prompt").toLowerCase()}`,
    packages: packages && found(packages, `${onTheWay || "Nothing"} on the way`),
    returns: returns && found(returns, `${returns.returns.length || "Nothing"} can go back`),
    bills: bills && found(bills, `${due?.length || "Nothing"} due`),
    spending:
      spending &&
      (spending.banks.length
        ? `${dollars(spending.month.total)} this month`
        : "No cards connected"),
    tax:
      tax &&
      (tax.enabled
        ? `${tax.papers.filter(({ status }) => status === "ready").length} of ${tax.papers.length} ${tax.papers.length === 1 ? "form" : "forms"} here`
        : "Off"),
    manuals: manuals && count(manuals.length, "product"),
    habits: habits && (habits.enabled ? `${habits.habits.length || "Nothing"} to offer` : "Off"),
    models: model ? modelLabel(model) : models && "No model",
    memory: facts && count(facts.length, "memory", "memories"),
    appearance: resolved === "dark" ? "Dark" : "Light",
    "sign-in": "Password and signed-in browsers",
    infrastructure: "What it uses, and storage",
    about: "Version, what's live and shortcuts",
  };
}

/** Every settings page, in groups: a list with statuses on phones, a slim menu on wider screens. */
export function SettingsList({ route }: { route: SettingsRoute }) {
  const [search, setSearch] = useState("");
  const statuses = useStatuses();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (id: SettingsSection) =>
    words.every((word) => `${PAGES[id].name} ${PAGES[id].words}`.toLowerCase().includes(word));
  const groups = GROUPS.map(({ title, pages }) => ({ title, pages: pages.filter(fits) })).filter(
    ({ pages }) => pages.length,
  );
  // A wide screen always shows a page beside the list, and starts with the first.
  const current = route === "index" ? "accounts" : route;
  return (
    <nav
      aria-label="Settings pages"
      className={cn(
        "scrollbar-thin border-border/70 w-full shrink-0 overflow-y-auto px-4 pt-4 pb-10 md:block md:w-64 md:border-e md:px-3 md:pb-4",
        route === "index" ? "page-in-left" : "hidden",
      )}
    >
      <div className="relative md:px-0.5">
        <SearchIcon
          aria-hidden
          className="text-muted-foreground absolute top-1/2 left-3.5 size-4 -translate-y-1/2"
        />
        <Input
          type="search"
          aria-label="Find a setting"
          placeholder="Find a setting"
          className="h-11 ps-10 md:h-9"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            const [first] = groups;
            if (e.key === "Enter" && words.length && first) openSettings(first.pages[0]);
          }}
        />
      </div>
      {!groups.length && (
        <p className="text-muted-foreground mt-5 px-2 text-sm">
          Nothing by that name. Try another word.
        </p>
      )}
      {groups.map(({ title, pages }) => (
        <section key={title} className="mt-5 md:mt-4">
          <h3 className="text-muted-foreground px-2 text-xs">{title}</h3>
          <ul className="bg-card/40 border-border/60 mt-2 overflow-hidden rounded-2xl border md:mt-1 md:rounded-none md:border-0 md:bg-transparent">
            {pages.map((id) => {
              const { name, Icon } = PAGES[id];
              const active = current === id;
              return (
                <li key={id} className="border-border/50 border-b last:border-b-0 md:border-b-0">
                  <button
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => openSettings(id)}
                    className={cn(
                      "focus-visible:ring-ring active:bg-accent/60 relative flex min-h-15 w-full items-center gap-3.5 px-4 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset md:min-h-8 md:gap-2.5 md:rounded-md md:px-2.5 md:py-1",
                      active
                        ? "md:text-foreground"
                        : "md:text-muted-foreground md:hover:text-foreground",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="settings-page"
                        aria-hidden
                        className="bg-accent absolute inset-0 hidden rounded-md md:block"
                        transition={{ type: "spring", stiffness: 480, damping: 36 }}
                      />
                    )}
                    <Icon
                      aria-hidden
                      className={cn(
                        "relative text-brass size-5 shrink-0 md:size-4",
                        !active && "md:text-inherit",
                      )}
                    />
                    <span className="relative min-w-0 flex-1">
                      <span className="block truncate text-[0.95rem] md:text-sm">{name}</span>
                      {statuses[id] && (
                        <span className="text-muted-foreground block truncate text-[0.8rem] md:hidden">
                          {statuses[id]}
                        </span>
                      )}
                    </span>
                    <ChevronRightIcon
                      aria-hidden
                      className="text-muted-foreground size-4 shrink-0 md:hidden"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}
