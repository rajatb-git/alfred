import type { RepliesState, WaitingReply } from "@alfred/shared";
import { useAui } from "@assistant-ui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PenLineIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useReplies } from "@/features/connections/queries";
import { personName } from "@/features/tools/google/format";
import { WaitingList } from "@/features/tools/replies/RepliesCards";
import { showChat } from "@/features/trips/route";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { MailSwitch } from "./MailSwitch";
import { Misreads, WrongButton } from "./Misreads";
import { PageHeading, Section } from "./parts";

export function RepliesSettings() {
  const aui = useAui();
  const client = useQueryClient();
  const { data, error } = useReplies();
  const dismiss = useMutation({
    mutationFn: (reply: WaitingReply) =>
      api<RepliesState>(`/api/replies/${encodeURIComponent(reply.id)}`, { method: "DELETE" }),
    onSuccess: (state) => client.setQueryData(queryKeys.replies, state),
    onError: (problem) => toast.error(problem.message),
  });
  const draft = async ({ on, person, subject }: WaitingReply) => {
    showChat();
    await aui.threads().switchToNewThread();
    const what = on === "me" ? "an answer to" : "a friendly nudge to";
    aui.composer().setText(`Write ${what} ${personName(person)} about "${subject}". Say that `);
  };
  const section = (title: string, on: WaitingReply["on"], none: string) => {
    const waiting = data?.waiting.filter((reply) => reply.on === on) ?? [];
    return (
      <Section title={title}>
        {waiting.length ? (
          <WaitingList
            waiting={waiting}
            action={(reply) => (
              <span className="flex shrink-0">
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 pointer-coarse:size-10"
                  aria-label={`Write to ${personName(reply.person)} about ${reply.subject}`}
                  title="Write it with Alfred"
                  onClick={() => void draft(reply)}
                >
                  <PenLineIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 pointer-coarse:size-10"
                  aria-label={`Take ${reply.subject} off the list`}
                  title="It needs no answer"
                  disabled={dismiss.isPending}
                  onClick={() => dismiss.mutate(reply)}
                >
                  <XIcon />
                </Button>
                <WrongButton
                  kind="reply"
                  id={reply.id}
                  name={reply.subject}
                  got={reply.says}
                  listKey={queryKeys.replies}
                />
              </span>
            )}
          />
        ) : (
          <p className="text-muted-foreground mt-1 text-sm">
            {data?.checkedAt ? none : "Not known until Alfred has read your email."}
          </p>
        )}
      </Section>
    );
  };
  return (
    <div>
      <PageHeading
        title="Unanswered email"
        more={
          <>
            <p>
              Alfred looks through the last three weeks of your email for questions you haven't
              answered, and for people who haven't got back to you after three days.
            </p>
            <p>
              Taking one off the list changes nothing in your mailbox, and it comes back if there's
              a new email.
            </p>
          </>
        }
      >
        Who's waiting for your answer, and who owes you one.
      </PageHeading>
      <MailSwitch
        path="/api/replies"
        queryKey={queryKeys.replies}
        watch={data}
        label="Find email that needs an answer"
        firstLook="The first look reads three weeks of email, so it can take a while."
      />
      {error && <p className="text-rose mt-4 text-sm">Couldn't load it: {error.message}</p>}
      {data?.enabled && (
        <>
          {section("Waiting for you", "me", "Nobody is waiting for you.")}
          {section("Haven't answered you", "them", "Nobody owes you an answer.")}
          <Misreads kind="reply" path="/api/replies" listKey={queryKeys.replies} />
        </>
      )}
    </div>
  );
}
