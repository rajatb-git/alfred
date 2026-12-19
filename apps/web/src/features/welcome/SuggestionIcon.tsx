import {
  BookMarkedIcon,
  CalendarDaysIcon,
  HouseIcon,
  ImageIcon,
  type LucideIcon,
  MailIcon,
  SearchIcon,
  SparkleIcon,
} from "lucide-react";
import type { SuggestionIcon as IconName } from "./suggestions";

const ICONS: Record<IconName, LucideIcon> = {
  calendar: CalendarDaysIcon,
  mail: MailIcon,
  home: HouseIcon,
  research: SearchIcon,
  photo: ImageIcon,
  memory: BookMarkedIcon,
};

export function SuggestionIcon({ name }: { name: string | undefined }) {
  const Icon = (name && ICONS[name as IconName]) || SparkleIcon;
  return <Icon className="size-4" />;
}
