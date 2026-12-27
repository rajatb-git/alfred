import type { RepliesResult, WaitingReply } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { MailQuestionIcon } from "lucide-react";
import type { ReactNode } from "react";
import { gmailThreadUrl } from "@/features/tools/google/format";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { useLivelyList } from "@/hooks/use-lively-list";

/** Conversations that wait for an answer, each opening its email. */
export function WaitingList({
  waiting,
  action,
}: {
  waiting: WaitingReply[];
  action?: (reply: WaitingReply) => ReactNode;
}) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-2">
      {waiting.map((reply) => (
        <li
          key={reply.id}
          className="border-border/70 flex items-start gap-3 border-b py-2.5 last:border-b-0"
        >
          <MailQuestionIcon aria-hidden className="text-brass mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1 text-sm">
            <a
              href={gmailThreadUrl(reply.account, reply.threadId)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline-offset-4 hover:underline"
            >
              {reply.subject}
            </a>
            <p className="text-muted-foreground">{reply.says}</p>
          </div>
          {action?.(reply)}
        </li>
      ))}
    </ul>
  );
}

/** replies_list and replies_dismiss. */
export const RepliesCard: ToolCallMessagePartComponent<Record<string, unknown>, RepliesResult> = ({
  result,
  status,
}) => {
  const icon = <MailQuestionIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking for emails without an answer
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  const { waiting, note } = result;
  if (!waiting?.length) return <Line icon={icon}>{note ?? "Nobody is waiting for an answer"}</Line>;
  return (
    <section
      aria-label="Waiting for an answer"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <MailQuestionIcon className="size-3.5" />
        Waiting for an answer
      </p>
      {note && <p className="text-rose mt-2 text-sm">{note}</p>}
      <WaitingList waiting={waiting} />
    </section>
  );
};
