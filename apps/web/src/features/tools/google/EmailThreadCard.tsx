import type { EmailAttachmentInfo, EmailThreadView, UploadRecord } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { FileIcon, MailOpenIcon, PaperclipIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { uploadUrl } from "@/runtime/attachment-adapter";
import { Quoted, Reveal, staggerItem, ToolRow } from "../web/parts";
import { fileSize, gmailThreadUrl, isICloudId, mailDate, personName } from "./format";
import { AccountTag, Prose } from "./parts";

function AttachmentChip({ file }: { file: EmailAttachmentInfo }) {
  return (
    <span className="border-border text-foreground/85 inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-xs">
      <PaperclipIcon className="text-muted-foreground size-3 shrink-0" />
      <span className="truncate">{file.filename}</span>
      <span className="text-muted-foreground shrink-0 tabular-nums">{fileSize(file.size)}</span>
    </span>
  );
}

export const EmailThreadCard: ToolCallMessagePartComponent<
  { threadId?: string; account?: string },
  EmailThreadView
> = ({ result, status }) => {
  const [open, setOpen] = useState(false);

  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow icon={<MailOpenIcon />} busy={!stopped} open={false} onToggle={() => {}} disabled>
          {stopped ? "Stopped reading the email" : "Reading the email"}
        </ToolRow>
      </div>
    );
  }

  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<MailOpenIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Couldn't read that email: {result.error}</span>
        </ToolRow>
      </div>
    );
  }

  const files = result.messages.flatMap((m) => m.attachments).length;
  return (
    <div className="my-1">
      <ToolRow
        icon={<MailOpenIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        trailing={
          <>
            <AccountTag account={result.account} />
            {files > 0 && <PaperclipIcon aria-label="Has attachments" className="size-3" />}
            <span className="tabular-nums">
              {result.messages.length === 1 ? "1 message" : `${result.messages.length} messages`}
            </span>
          </>
        }
      >
        Read <Quoted>{result.subject}</Quoted>
      </ToolRow>
      <Reveal open={open}>
        <ol className="border-border ms-2 mt-1 mb-2 space-y-3 border-s ps-4">
          {result.messages.map((message, i) => (
            <motion.li key={message.id} {...staggerItem(i)} className="min-w-0">
              <p className="flex items-baseline gap-2 text-sm">
                <span className="text-foreground min-w-0 truncate font-medium">
                  {personName(message.from)}
                </span>
                <time
                  dateTime={message.timestamp}
                  title={message.date}
                  className="text-muted-foreground ms-auto shrink-0 text-xs tabular-nums"
                >
                  {mailDate(message.timestamp)}
                </time>
              </p>
              <Prose
                markdown={message.body}
                className="text-foreground/80 mt-1 max-h-64 overflow-y-auto text-[13px] [overflow-wrap:anywhere]"
              />
              {message.attachments.length > 0 && (
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {message.attachments.map((file) => (
                    <AttachmentChip key={file.attachmentId} file={file} />
                  ))}
                </p>
              )}
            </motion.li>
          ))}
          <li>
            <a
              href={gmailThreadUrl(result.account, result.threadId)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted-foreground hover:text-brass text-xs underline-offset-4 hover:underline"
            >
              {isICloudId(result.threadId) ? "Open iCloud Mail" : "Open in Gmail"}
            </a>
          </li>
        </ol>
      </Reveal>
    </div>
  );
};

type AttachmentResult = { upload?: UploadRecord; note?: string; error?: string };

/** An attachment brought into the chat: the file itself, ready to open. */
export const AttachmentCard: ToolCallMessagePartComponent<
  { messageId?: string; filename?: string },
  AttachmentResult
> = ({ args, result, status }) => {
  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow icon={<PaperclipIcon />} busy={!stopped} open={false} onToggle={() => {}} disabled>
          {stopped ? "Stopped fetching" : "Fetching"}{" "}
          {args?.filename ? <Quoted>{args.filename}</Quoted> : "the attachment"}
        </ToolRow>
      </div>
    );
  }
  if (result.error || !result.upload) {
    return (
      <div className="my-1">
        <ToolRow icon={<PaperclipIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">
            Couldn't fetch the attachment: {result.error ?? "it wasn't found"}
          </span>
        </ToolRow>
      </div>
    );
  }
  const file = result.upload;
  return (
    <div className="my-1">
      <ToolRow icon={<PaperclipIcon />} open={false} onToggle={() => {}} disabled>
        Brought the attachment into the chat
      </ToolRow>
      <a
        href={uploadUrl(file.id)}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:bg-accent/60 border-border ms-6.5 mb-1 inline-flex max-w-[calc(100%-1.625rem)] items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-colors"
      >
        {file.kind === "image" && !file.extractError ? (
          <img
            src={`/api/uploads/${file.id}/preview`}
            alt=""
            className="size-9 shrink-0 rounded-md object-cover"
          />
        ) : (
          <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
            <FileIcon className="size-4" />
          </span>
        )}
        <span className="min-w-0">
          <span className="text-foreground block truncate text-sm">{file.name}</span>
          <span className="text-muted-foreground block text-xs tabular-nums">
            {fileSize(file.size)}
            {file.pages ? `, ${file.pages === 1 ? "1 page" : `${file.pages} pages`}` : ""}
          </span>
        </span>
      </a>
    </div>
  );
};
