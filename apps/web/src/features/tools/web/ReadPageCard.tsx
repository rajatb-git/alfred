import type { ReadPageToolResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { BookOpenIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { Quoted, Reveal, SiteIcon, ToolRow } from "./parts";
import { hostOf, plainText } from "./sources";

type Args = { url?: string; maxChars?: number };

const PREVIEW_CHARS = 700;

export const ReadPageCard: ToolCallMessagePartComponent<Args, ReadPageToolResult> = ({
  args,
  result,
  status,
}) => {
  const [open, setOpen] = useState(false);
  const url = result?.url ?? args?.url ?? "";
  const host = url ? hostOf(url) : "";

  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow
          icon={<BookOpenIcon />}
          busy={!stopped}
          open={false}
          onToggle={() => {}}
          disabled
          trailing={url ? <SiteIcon url={url} /> : undefined}
        >
          {stopped ? "Stopped reading" : "Reading"} {host}
        </ToolRow>
      </div>
    );
  }

  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<BookOpenIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">
            Couldn't read {host}: {result.error}
          </span>
        </ToolRow>
      </div>
    );
  }

  const preview = plainText(result.content ?? "").slice(0, PREVIEW_CHARS);
  return (
    <div className="my-1">
      <ToolRow
        icon={<BookOpenIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        trailing={
          <>
            <SiteIcon url={url} />
            <span className="max-w-40 truncate">{host}</span>
          </>
        }
      >
        Read <Quoted>{result.title || host}</Quoted>
      </ToolRow>
      <Reveal open={open}>
        <div className="border-border ms-2 mt-1 mb-2 border-s ps-4">
          {preview && (
            <p className="text-muted-foreground line-clamp-6 text-[13px] leading-relaxed whitespace-pre-line">
              {preview}
            </p>
          )}
          <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {result.truncated && result.totalChars ? (
              <span>
                Alfred read the first {(result.content?.length ?? 0).toLocaleString()} of{" "}
                {result.totalChars.toLocaleString()} characters.
              </span>
            ) : null}
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brass inline-flex items-center gap-1 hover:underline"
            >
              Open the page
              <ExternalLinkIcon className="size-3" aria-hidden />
            </a>
          </p>
        </div>
      </Reveal>
    </div>
  );
};
