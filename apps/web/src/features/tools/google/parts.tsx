import type { GoogleAccountRecord } from "@alfred/shared";
import type { ToolCallMessagePartProps } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, LoaderIcon, XCircleIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useId, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { parsePerson } from "./format";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function useGoogleAccounts() {
  return useQuery({
    queryKey: [...queryKeys.google, "accounts"],
    queryFn: () => api<GoogleAccountRecord[]>("/api/google/accounts"),
    staleTime: 60_000,
  });
}

/** Each account keeps one colour everywhere, in the order they were connected. */
const TONES = ["var(--brass)", "var(--verdigris)", "#8e7cc3", "var(--rose)"];

/** The address an account argument means: an email, a label, or the default when left out. */
export function useAccountEmail(account: string | undefined): string | undefined {
  const { data: accounts = [] } = useGoogleAccounts();
  const wanted = account?.trim().toLowerCase();
  const match = wanted
    ? accounts.find((a) => a.email.toLowerCase() === wanted || a.label?.toLowerCase() === wanted)
    : (accounts.find((a) => a.isDefault) ?? accounts[0]);
  return match?.email ?? account;
}

export function useAccountTone() {
  const { data: accounts = [] } = useGoogleAccounts();
  return (email: string | undefined) => {
    const wanted = email?.trim().toLowerCase();
    const index = accounts.findIndex(
      (a) => a.email.toLowerCase() === wanted || (!!a.label && a.label.toLowerCase() === wanted),
    );
    const account = accounts[index];
    return {
      label: account?.label || email || "",
      color: TONES[Math.max(0, index) % TONES.length]!,
      /** Only worth showing when there's more than one account to tell apart. */
      shown: accounts.length > 1,
    };
  };
}

/** Which account something came from, as a coloured dot and its label. */
export function AccountTag({
  account,
  className,
  always,
}: {
  account?: string;
  className?: string;
  always?: boolean;
}) {
  const tone = useAccountTone()(account);
  if (!account || (!tone.shown && !always)) return null;
  return (
    <span
      className={cn(
        "text-muted-foreground inline-flex min-w-0 items-center gap-1.5 text-xs",
        className,
      )}
    >
      <span
        aria-hidden
        className="size-1.5 shrink-0 rounded-full"
        style={{ background: tone.color }}
      />
      <span className="truncate">{tone.label}</span>
    </span>
  );
}

/** Just the account's colour, beside an address that's already written out. */
export function AccountDot({ account }: { account?: string }) {
  const tone = useAccountTone()(account);
  if (!account || !tone.shown) return null;
  return (
    <span
      aria-hidden
      title={tone.label}
      className="size-1.5 shrink-0 rounded-full"
      style={{ background: tone.color }}
    />
  );
}

/** Accounts that couldn't be read, said once under the list. */
export function AccountErrors({ errors }: { errors?: { account: string; error: string }[] }) {
  if (!errors?.length) return null;
  return (
    <ul className="text-rose mt-1 space-y-0.5 text-xs">
      {errors.map((e) => (
        <li key={e.account}>
          Couldn't reach {e.account}: {e.error}
        </li>
      ))}
    </ul>
  );
}

/** An email's body, written by Alfred in Markdown. Raw HTML in it is shown as text. */
export function Prose({ markdown, className }: { markdown: string; className?: string }) {
  return (
    <div
      className={cn(
        "text-foreground/90 space-y-2.5 text-sm leading-relaxed [&_a]:text-brass [&_a]:underline [&_li]:ms-4 [&_ol]:list-decimal [&_strong]:font-semibold [&_ul]:list-disc",
        className,
      )}
    >
      <Markdown remarkPlugins={[remarkGfm]}>{markdown}</Markdown>
    </div>
  );
}

type ApprovalProps = Pick<
  ToolCallMessagePartProps,
  "approval" | "status" | "result" | "respondToApproval"
>;

export type Decision = "pending" | "approved" | "declined" | "none";

/** Where an action card stands: its approval, then how the action went. */
export type CardState = Decision | "done" | "failed" | "skipped";

/** What assistant-ui records when the owner sends a new message instead of answering. */
const MOVED_ON = "User cancelled tool call by sending a new message.";

/** The record line when the owner moved on without answering. */
export function Skipped() {
  return (
    <p className="text-muted-foreground mt-4 flex items-center gap-2 border-t border-border/70 pt-3 text-sm">
      <XCircleIcon className="size-3.5" />
      Not answered, so nothing was done
    </p>
  );
}

/** Where an approval gate stands: waiting on the owner, said yes, said no, or never asked. */
export function decisionOf({
  approval,
  status,
}: Pick<ApprovalProps, "approval" | "status">): Decision {
  if (!approval) return "none";
  if (approval.approved === true) return "approved";
  if (approval.approved === false || approval.resolution) return "declined";
  return status.type === "requires-action" ? "pending" : "none";
}

/** Where a card stands, counting the tool's own answer once it has one. */
export function stateOf(
  props: Pick<ApprovalProps, "approval" | "status">,
  result: { error?: string } | undefined,
): CardState {
  const decision = decisionOf(props);
  // A declined call still gets a result: the owner's note, passed on to Alfred.
  if (decision === "declined") return decision;
  if (result?.error === MOVED_ON) return "skipped";
  if (result) return result.error ? "failed" : "done";
  return decision;
}

/**
 * Approve or decline, with an optional note for Alfred. Typing a note turns "decline" into
 * "ask for changes", so the owner can steer without starting over. Once decided, the bar
 * becomes a record of what was decided.
 */
export function ApprovalBar({
  props,
  approve,
  decline,
  working,
  declined,
  danger,
}: {
  props: ApprovalProps;
  /** What approving does: "Send", "Add to calendar". */
  approve: string;
  /** What declining does: "Don't send". */
  decline: string;
  /** While it runs: "Sending". */
  working: string;
  /** Afterwards, when declined: "Not sent". */
  declined: string;
  danger?: boolean;
}) {
  const decision = decisionOf(props);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();

  const respond = async (approved: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await props.respondToApproval({
        approved,
        ...(!approved && note.trim() ? { reason: note.trim() } : {}),
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That didn't go through. Try again.");
      setBusy(false);
    }
  };

  const running =
    decision === "approved" && props.result === undefined && props.status.type === "running";
  return (
    <AnimatePresence mode="wait" initial={false}>
      {decision === "pending" ? (
        <motion.div
          key="ask"
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
          className="border-border/70 mt-4 flex flex-wrap items-center gap-2 border-t pt-3"
        >
          <label htmlFor={noteId} className="sr-only">
            A note for Alfred
          </label>
          <input
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && note.trim()) {
                e.preventDefault();
                void respond(false);
              }
            }}
            disabled={busy}
            placeholder="Or tell Alfred what to change"
            className="placeholder:text-muted-foreground/70 focus-visible:border-ring min-w-0 flex-1 basis-48 rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm outline-none transition-colors hover:border-border"
          />
          <div className="ms-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void respond(false)}>
              {note.trim() ? "Ask for changes" : decline}
            </Button>
            <Button
              size="sm"
              variant={danger ? "destructive" : "default"}
              disabled={busy}
              onClick={() => void respond(true)}
            >
              {approve}
            </Button>
          </div>
          {error && <p className="text-rose w-full text-xs">{error}</p>}
        </motion.div>
      ) : running ? (
        <motion.p
          key="working"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="text-muted-foreground mt-4 flex items-center gap-2 border-t border-border/70 pt-3 text-sm"
        >
          <LoaderIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
          <span className="shimmer motion-reduce:animate-none">{working}</span>
        </motion.p>
      ) : decision === "declined" ? (
        <motion.div
          key="declined"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-muted-foreground mt-4 border-t border-border/70 pt-3 text-sm"
        >
          <p className="flex items-center gap-2">
            <XCircleIcon className="size-3.5" />
            {props.approval?.resolution ? "Not answered in time, so nothing was done" : declined}
          </p>
          {props.approval?.reason && (
            <p className="text-foreground/80 mt-1 ps-5.5 italic">“{props.approval.reason}”</p>
          )}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** The record line under a finished action: what happened, and where to see it. */
export function Done({
  children,
  link,
}: {
  children: ReactNode;
  link?: { href: string; label: string };
}) {
  return (
    <motion.p
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: EASE_OUT }}
      className="text-muted-foreground mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 pt-3 text-sm"
    >
      <span className="text-foreground flex items-center gap-2">
        <CheckIcon className="text-verdigris size-3.5" />
        {children}
      </span>
      {link && (
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-brass underline-offset-4 hover:underline"
        >
          {link.label}
        </a>
      )}
    </motion.p>
  );
}

/**
 * The card an action waits in for the owner's say-so. A brass rule draws across the top as it
 * arrives: the one moment in a thread that asks for attention.
 */
export function ActionCard({
  label,
  icon,
  heading,
  state,
  children,
}: {
  label: string;
  icon: ReactNode;
  heading: ReactNode;
  state: CardState;
  children: ReactNode;
}) {
  const waiting = state === "pending";
  return (
    <motion.section
      aria-label={label}
      data-state={state}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: state === "declined" || state === "skipped" ? 0.72 : 1, y: 0 }}
      transition={{ duration: 0.32, ease: EASE_OUT }}
      className={cn(
        "glass-strong relative my-2 overflow-hidden rounded-2xl border px-4 pt-3.5 pb-3.5 sm:px-5",
        waiting ? "border-brass/40" : "border-glass-border",
      )}
    >
      <motion.span
        aria-hidden
        initial={{ scaleX: 0 }}
        animate={{ scaleX: waiting ? 1 : 0.18, opacity: waiting ? 1 : 0.5 }}
        transition={{ duration: waiting ? 0.7 : 0.4, ease: EASE_OUT }}
        className="bg-brass absolute inset-x-0 top-0 h-px origin-left"
      />
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <span className="text-brass flex size-3.5 items-center justify-center [&_svg]:size-3.5">
          {icon}
        </span>
        {heading}
      </p>
      {children}
    </motion.section>
  );
}

/** The record line when an action was tried and failed. */
export function Failed({ children }: { children: ReactNode }) {
  return (
    <motion.p
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="text-rose mt-4 flex items-start gap-2 border-t border-border/70 pt-3 text-sm"
    >
      <XCircleIcon className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </motion.p>
  );
}

/** Addresses as names, with the address beside each name for checking. */
export function People({ list }: { list: string[] }) {
  if (!list.length) return <span className="text-muted-foreground">Nobody yet</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {list.map((entry) => {
        const person = parsePerson(entry);
        return (
          <span key={entry} className="min-w-0 [overflow-wrap:anywhere]">
            {person.name ? (
              <>
                <span className="text-foreground">{person.name}</span>{" "}
                <span className="text-muted-foreground text-xs">{person.email}</span>
              </>
            ) : (
              <span className="text-foreground">{person.email}</span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** One "To" or "When" line of a card: a quiet label and its value. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[3.5rem_1fr] items-baseline gap-2 text-sm">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
