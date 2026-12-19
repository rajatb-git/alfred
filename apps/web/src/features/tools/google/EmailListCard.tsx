import type { EmailSummary, GmailSearchResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { MailIcon, StarIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Quoted, Reveal, staggerItem, ToolRow } from "../web/parts";
import { gmailThreadUrl, mailDate, personName } from "./format";
import { AccountErrors, AccountTag } from "./parts";

type Args = { query?: string; account?: string; max?: number };

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function EmailRow({ email, index }: { email: EmailSummary; index: number }) {
  return (
    <motion.li {...staggerItem(index)}>
      <a
        href={gmailThreadUrl(email.account, email.threadId)}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:bg-accent/60 group/mail -mx-2 grid grid-cols-[0.5rem_1fr_auto] items-baseline gap-x-2.5 rounded-lg px-2 py-2 transition-colors"
      >
        <span
          role="img"
          aria-label={email.unread ? "Unread" : undefined}
          className={cn(
            "size-1.5 self-center rounded-full",
            email.unread ? "bg-brass" : "bg-transparent",
          )}
        />
        <span className="min-w-0">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 truncate text-sm",
                email.unread ? "text-foreground font-semibold" : "text-foreground/85",
              )}
            >
              {personName(email.from)}
            </span>
            {email.starred && (
              <StarIcon aria-label="Starred" className="text-brass size-3 shrink-0 self-center" />
            )}
            <AccountTag account={email.account} className="ms-auto shrink-0 ps-2" />
          </span>
          <span
            className={cn(
              "group-hover/mail:text-brass block truncate text-sm transition-colors",
              email.unread ? "text-foreground" : "text-foreground/80",
            )}
          >
            {email.subject || "(no subject)"}
          </span>
          {email.snippet && (
            <span className="text-muted-foreground line-clamp-1 text-[13px] leading-snug">
              {email.snippet}
            </span>
          )}
        </span>
        <time
          dateTime={email.timestamp}
          title={email.date}
          className="text-muted-foreground text-xs tabular-nums"
        >
          {mailDate(email.timestamp)}
        </time>
      </a>
    </motion.li>
  );
}

export const EmailListCard: ToolCallMessagePartComponent<Args, GmailSearchResult> = ({
  args,
  result,
  status,
}) => {
  const [open, setOpen] = useState(true);
  const query = result?.query || args?.query || "";

  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow icon={<MailIcon />} busy={!stopped} open={false} onToggle={() => {}} disabled>
          {stopped ? "Mail search stopped" : "Searching mail for"}{" "}
          {query && <Quoted>{query}</Quoted>}
        </ToolRow>
      </div>
    );
  }

  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<MailIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Mail search failed: {result.error}</span>
        </ToolRow>
      </div>
    );
  }

  const mails = result.results;
  const unread = mails.filter((m) => m.unread).length;
  return (
    <div className="my-1">
      <ToolRow
        icon={<MailIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!mails.length && !result.errors?.length}
        trailing={
          <span className="tabular-nums">
            {count(mails.length, "conversation", "conversations")}
            {unread > 0 && <span className="text-brass">, {unread} unread</span>}
          </span>
        }
      >
        Searched mail for <Quoted>{query}</Quoted>
      </ToolRow>
      <Reveal open={open}>
        <div className="border-border ms-2 mt-1 mb-2 border-s ps-4">
          {mails.length > 0 ? (
            <ol className="space-y-0.5">
              {mails.map((email, i) => (
                <EmailRow key={`${email.account}:${email.threadId}`} email={email} index={i} />
              ))}
            </ol>
          ) : (
            <p className="text-muted-foreground py-1 text-sm">Nothing matched.</p>
          )}
          <AccountErrors errors={result.errors} />
        </div>
      </Reveal>
    </div>
  );
};
