import type { DraftInput, ReplyPreview, SentMailResult, UploadRecord } from "@alfred/shared";
import type { ToolCallMessagePartComponent, ToolCallMessagePartProps } from "@assistant-ui/react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { FilePenLineIcon, LoaderIcon, PaperclipIcon, ReplyIcon, SendIcon } from "lucide-react";
import type { ReactNode } from "react";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { fileSize, gmailDraftsUrl, gmailThreadUrl, splitPeople } from "./format";
import {
  AccountDot,
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Field,
  People,
  Prose,
  Skipped,
  stateOf,
  useAccountEmail,
} from "./parts";

type ReplyArgs = {
  threadId?: string;
  body?: string;
  replyAll?: boolean;
  attachmentIds?: string[];
  account?: string;
};

type Recipients = { to: string[]; cc: string[]; bcc: string[] };

type Kind = "send" | "reply" | "draft";

function Attachments({ ids }: { ids: string[] }) {
  const files = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["uploads", id],
      queryFn: () => api<UploadRecord>(`/api/uploads/${encodeURIComponent(id)}`),
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  if (!ids.length) return null;
  return (
    <p className="mt-3 flex flex-wrap gap-1.5">
      {files.map((file, i) => (
        <span
          key={ids[i]}
          className="border-border text-foreground/85 inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-xs"
        >
          <PaperclipIcon className="text-muted-foreground size-3 shrink-0" />
          <span className="truncate">
            {file.data?.name ?? (file.isError ? "A missing file" : "…")}
          </span>
          {file.data && (
            <span className="text-muted-foreground shrink-0 tabular-nums">
              {fileSize(file.data.size)}
            </span>
          )}
        </span>
      ))}
    </p>
  );
}

function useReplyPreview(args: ReplyArgs | undefined, enabled: boolean) {
  const threadId = args?.threadId;
  const params = new URLSearchParams({
    threadId: threadId ?? "",
    ...(args?.account ? { account: args.account } : {}),
    ...(args?.replyAll ? { replyAll: "true" } : {}),
  });
  return useQuery({
    queryKey: [...queryKeys.google, "reply-preview", threadId, args?.account, !!args?.replyAll],
    queryFn: () => api<ReplyPreview>(`/api/google/reply-preview?${params}`),
    enabled: enabled && Boolean(threadId),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

const HEADINGS: Record<Kind, { label: string; icon: ReactNode }> = {
  send: { label: "New email", icon: <SendIcon /> },
  reply: { label: "Reply", icon: <ReplyIcon /> },
  draft: { label: "Draft", icon: <FilePenLineIcon /> },
};

function MailCard({
  kind,
  props,
  account,
  to,
  cc,
  bcc,
  subject,
  body,
  attachmentIds,
  replyAll,
  previewError,
}: {
  kind: Kind;
  props: ToolCallMessagePartProps<Record<string, unknown>, SentMailResult>;
  account?: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject?: string;
  body: string;
  attachmentIds: string[];
  replyAll?: boolean;
  previewError?: string;
}) {
  const { result, status } = props;
  const state = stateOf(props, result);
  const from = useAccountEmail(result?.account ?? account);
  const heading = HEADINGS[kind];
  const writing = status.type === "running" && !props.approval && kind !== "draft";
  const threadId = result?.threadId;

  return (
    <ActionCard
      label={heading.label}
      icon={heading.icon}
      state={state}
      heading={
        <>
          {heading.label}
          {kind === "reply" && replyAll ? " to everyone" : ""}
          {writing && <span className="shimmer motion-reduce:animate-none">, writing</span>}
        </>
      }
    >
      <h3 className="font-display text-foreground mt-1.5 text-[1.6rem] leading-tight font-medium text-balance [overflow-wrap:anywhere]">
        {subject || <span className="text-muted-foreground">No subject yet</span>}
      </h3>
      <dl className="mt-3 space-y-1">
        <Field label="From">
          <span className="flex items-center gap-2">
            <span className="text-foreground">{from ?? "Your default account"}</span>
            <AccountDot account={from} />
          </span>
        </Field>
        <Field label="To">
          {previewError ? <span className="text-rose">{previewError}</span> : <People list={to} />}
        </Field>
        {cc.length > 0 && (
          <Field label="Cc">
            <People list={cc} />
          </Field>
        )}
        {bcc.length > 0 && (
          <Field label="Bcc">
            <People list={bcc} />
          </Field>
        )}
      </dl>
      <div className="border-border/70 mt-3 border-t pt-3">
        {body ? (
          <Prose markdown={body} className="max-h-80 overflow-y-auto [overflow-wrap:anywhere]" />
        ) : (
          <p className="text-muted-foreground text-sm">…</p>
        )}
        <Attachments ids={attachmentIds} />
      </div>

      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>
          {kind === "draft" ? "The draft wasn't saved" : "Not sent"}: {result?.error}
        </Failed>
      ) : state === "done" ? (
        kind === "draft" ? (
          <Done link={from ? { href: gmailDraftsUrl(from), label: "Open drafts" } : undefined}>
            Saved to drafts
          </Done>
        ) : (
          <Done
            link={
              from && threadId
                ? { href: gmailThreadUrl(from, threadId), label: "Open in Gmail" }
                : undefined
            }
          >
            Sent
          </Done>
        )
      ) : kind === "draft" ? (
        status.type === "running" && (
          <p className="text-muted-foreground mt-4 flex items-center gap-2 border-t border-border/70 pt-3 text-sm">
            <LoaderIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
            <span className="shimmer motion-reduce:animate-none">Saving the draft</span>
          </p>
        )
      ) : status.type === "incomplete" && state === "none" ? (
        <Failed>Stopped, so nothing was sent</Failed>
      ) : (
        <ApprovalBar
          props={props}
          approve="Send"
          decline="Don't send"
          working="Sending"
          declined="Not sent"
        />
      )}
    </ActionCard>
  );
}

const composeCard =
  (kind: "send" | "draft"): ToolCallMessagePartComponent<Partial<DraftInput>, SentMailResult> =>
  (props) => {
    const { args = {}, approval, result } = props;
    // A name alone is looked up in the contacts, so the owner sees the address before saying yes.
    const { to, cc, bcc } = args;
    const isNamed = [to, cc, bcc].flatMap(splitPeople).some((who) => !who.includes("@"));
    const found = useQuery({
      queryKey: [...queryKeys.google, "recipients", to, cc, bcc],
      queryFn: () => api<Recipients>("/api/google/recipients", jsonBody({ to: to ?? [], cc, bcc })),
      enabled: isNamed && Boolean(approval) && !result,
    });
    return (
      <MailCard
        kind={kind}
        props={props as ToolCallMessagePartProps<Record<string, unknown>, SentMailResult>}
        account={args.account}
        to={result?.to ?? found.data?.to ?? splitPeople(to)}
        cc={found.data?.cc ?? splitPeople(cc)}
        bcc={found.data?.bcc ?? splitPeople(bcc)}
        previewError={found.isError ? "Couldn't look up who this goes to." : undefined}
        subject={args.subject}
        body={args.body ?? ""}
        attachmentIds={args.attachmentIds ?? []}
      />
    );
  };

export const EmailSendCard = composeCard("send");
export const EmailDraftCard = composeCard("draft");

/** A reply shows who it will really go to, which the server works out from the thread. */
export const EmailReplyCard: ToolCallMessagePartComponent<ReplyArgs, SentMailResult> = (props) => {
  const { args = {}, result } = props;
  const preview = useReplyPreview(args, !result);
  return (
    <MailCard
      kind="reply"
      props={props as ToolCallMessagePartProps<Record<string, unknown>, SentMailResult>}
      account={preview.data?.account ?? args.account}
      to={result?.to ?? preview.data?.to ?? []}
      cc={preview.data?.cc ?? []}
      bcc={[]}
      subject={result?.subject ?? preview.data?.subject}
      body={args.body ?? ""}
      attachmentIds={args.attachmentIds ?? []}
      replyAll={args.replyAll}
      previewError={preview.isError && !result ? "Couldn't work out who this goes to." : undefined}
    />
  );
};
