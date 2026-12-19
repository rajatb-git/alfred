import type { EmailSummary } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import { ArchiveIcon, MailCheckIcon, TagIcon, Trash2Icon } from "lucide-react";
import { motion } from "motion/react";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { staggerItem } from "../web/parts";
import { mailDate, personName } from "./format";
import { AccountTag, ActionCard, ApprovalBar, Done, Failed, Skipped, stateOf } from "./parts";

type Args = {
  messageIds?: string[];
  archive?: boolean;
  markRead?: boolean;
  addLabels?: string[];
  removeLabels?: string[];
  trash?: boolean;
  account?: string;
};

type Result = { account?: string; changed?: number; summary?: string; error?: string };

const emails = (n: number) => (n === 1 ? "1 email" : `${n} emails`);
const quoted = (labels: string[]) => labels.map((l) => `‘${l}’`).join(", ");

/** What the change does, in the words a person would use for it. */
export function describeChange(args: Args): {
  heading: string;
  approve: string;
  working: string;
  icon: "trash" | "archive" | "read" | "label";
} {
  const n = args.messageIds?.length ?? 0;
  if (args.trash)
    return {
      heading: `Move ${emails(n)} to the trash`,
      approve: "Move to trash",
      working: "Moving to the trash",
      icon: "trash",
    };
  const many = emails(n);
  const parts = [
    args.archive && "archive",
    args.markRead === true && "mark read",
    args.markRead === false && "mark unread",
    args.addLabels?.length && `label ${quoted(args.addLabels)}`,
    args.removeLabels?.length && `take off ${quoted(args.removeLabels)}`,
  ].filter((p): p is string => Boolean(p));
  if (parts.length > 1)
    return {
      heading: `Change ${many}: ${parts.join(", ")}`,
      approve: "Apply",
      working: "Updating",
      icon: args.archive ? "archive" : "label",
    };
  if (args.archive)
    return {
      heading: `Archive ${many}`,
      approve: "Archive",
      working: "Archiving",
      icon: "archive",
    };
  if (args.markRead !== undefined) {
    const word = args.markRead ? "read" : "unread";
    return {
      heading: `Mark ${many} ${word}`,
      approve: `Mark ${word}`,
      working: "Updating",
      icon: "read",
    };
  }
  if (args.addLabels?.length)
    return {
      heading: `Label ${many} ${quoted(args.addLabels)}`,
      approve: "Add label",
      working: "Labelling",
      icon: "label",
    };
  if (args.removeLabels?.length)
    return {
      heading: `Take ${quoted(args.removeLabels)} off ${many}`,
      approve: "Take label off",
      working: "Updating",
      icon: "label",
    };
  return { heading: `Change ${many}`, approve: "Apply", working: "Updating", icon: "label" };
}

const ICONS = {
  trash: <Trash2Icon />,
  archive: <ArchiveIcon />,
  read: <MailCheckIcon />,
  label: <TagIcon />,
};

export const EmailModifyCard: ToolCallMessagePartComponent<Args, Result> = (props) => {
  const { args = {}, result } = props;
  const ids = args.messageIds ?? [];
  const params = new URLSearchParams({
    ids: ids.join(","),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...(args.account ? { account: args.account } : {}),
  });
  const summaries = useQuery({
    queryKey: [...queryKeys.google, "summaries", ids.join(","), args.account],
    queryFn: () => api<EmailSummary[]>(`/api/google/message-summaries?${params}`),
    enabled: ids.length > 0 && props.status.type !== "running",
    staleTime: 5 * 60_000,
  });
  const change = describeChange(args);
  const state = stateOf(props, result);
  const list = summaries.data ?? [];

  return (
    <ActionCard
      label="Change emails"
      icon={ICONS[change.icon]}
      state={state}
      heading={
        <>
          {change.heading}
          <AccountTag account={result?.account ?? args.account} className="ms-auto" />
        </>
      }
    >
      <ul className="mt-2 space-y-1">
        {list.slice(0, 8).map((email, i) => (
          <motion.li
            key={email.id}
            {...staggerItem(i)}
            className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 text-sm"
          >
            <span className="min-w-0 truncate">
              <span className="text-foreground">{personName(email.from)}</span>
              <span className="text-muted-foreground"> {email.subject}</span>
            </span>
            <time dateTime={email.timestamp} className="text-muted-foreground text-xs tabular-nums">
              {mailDate(email.timestamp)}
            </time>
          </motion.li>
        ))}
        {list.length > 8 && (
          <li className="text-muted-foreground text-xs">and {emails(list.length - 8)} more</li>
        )}
        {summaries.isPending && ids.length > 0 && (
          <li className="text-muted-foreground shimmer text-sm motion-reduce:animate-none">
            Looking up {emails(ids.length)}
          </li>
        )}
        {summaries.isSuccess && !list.length && (
          <li className="text-muted-foreground text-sm">
            {emails(ids.length)} that couldn't be looked up
          </li>
        )}
      </ul>
      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>Nothing changed: {result?.error}</Failed>
      ) : state === "done" ? (
        <Done>{result?.summary ?? "Done"}</Done>
      ) : (
        <ApprovalBar
          props={props}
          approve={change.approve}
          decline={ids.length === 1 ? "Leave it" : "Leave them"}
          working={change.working}
          declined="Left as they were"
          danger={change.icon === "trash"}
        />
      )}
    </ActionCard>
  );
};
