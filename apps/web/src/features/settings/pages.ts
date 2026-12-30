import {
  BellIcon,
  BookmarkIcon,
  BookOpenTextIcon,
  CalendarClockIcon,
  CpuIcon,
  FileTextIcon,
  HouseIcon,
  InfoIcon,
  KeyRoundIcon,
  type LucideIcon,
  MailQuestionIcon,
  PackageIcon,
  PaletteIcon,
  PlugIcon,
  ReceiptTextIcon,
  ServerIcon,
  Undo2Icon,
  UserRoundIcon,
  WalletIcon,
} from "lucide-react";
import type { SettingsSection } from "./route";

/** Each settings page: its name, its icon, and other words someone may look for it by. */
export const PAGES: Record<SettingsSection, { name: string; Icon: LucideIcon; words: string }> = {
  accounts: {
    name: "Accounts",
    Icon: UserRoundIcon,
    words: "google gmail icloud apple mail calendar drive contacts",
  },
  connections: {
    name: "Connections",
    Icon: PlugIcon,
    words:
      "home assistant voice android phone app proxmox maps places flights flightaware films movies series tmdb mcp servers key",
  },
  notifications: {
    name: "Notifications",
    Icon: BellIcon,
    words: "alerts mqtt broker frigate portfolio phone push",
  },
  replies: {
    name: "Unanswered email",
    Icon: MailQuestionIcon,
    words: "replies waiting answer",
  },
  schedules: {
    name: "Reminders and schedules",
    Icon: CalendarClockIcon,
    words: "scheduled prompts routine daily",
  },
  packages: {
    name: "Packages",
    Icon: PackageIcon,
    words: "parcels deliveries tracking shipping",
  },
  returns: { name: "Returns", Icon: Undo2Icon, words: "send back refund shops" },
  bills: { name: "Bills", Icon: ReceiptTextIcon, words: "subscriptions payments due renewals" },
  spending: { name: "Spending", Icon: WalletIcon, words: "budget cards banks plaid money" },
  tax: { name: "Tax forms", Icon: FileTextIcon, words: "taxes w-2 1099" },
  manuals: {
    name: "Manuals and upkeep",
    Icon: BookOpenTextIcon,
    words: "warranty instructions appliances products",
  },
  habits: {
    name: "Home habits",
    Icon: HouseIcon,
    words: "home assistant automations automate lights routine",
  },
  models: {
    name: "Models",
    Icon: CpuIcon,
    words: "ollama default model context size check-up",
  },
  memory: { name: "Memory", Icon: BookmarkIcon, words: "facts remember forget" },
  appearance: {
    name: "Appearance",
    Icon: PaletteIcon,
    words: "theme light dark motion animations",
  },
  "sign-in": { name: "Sign-in", Icon: KeyRoundIcon, words: "password browsers devices" },
  infrastructure: {
    name: "Infrastructure",
    Icon: ServerIcon,
    words: "system storage disk memory processor debug mode",
  },
  about: { name: "About", Icon: InfoIcon, words: "version updates shortcuts keyboard data backup" },
};

export const GROUPS: { title: string; pages: SettingsSection[] }[] = [
  { title: "Connected to Alfred", pages: ["accounts", "connections", "notifications"] },
  {
    title: "What Alfred keeps track of",
    pages: [
      "replies",
      "schedules",
      "packages",
      "returns",
      "bills",
      "spending",
      "tax",
      "manuals",
      "habits",
    ],
  },
  { title: "How Alfred works", pages: ["models", "memory", "appearance"] },
  { title: "This server", pages: ["sign-in", "infrastructure", "about"] },
];
