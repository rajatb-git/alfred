import { CheckIcon, CopyIcon } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Copies text. Browsers only offer the clipboard API on https or localhost, and Alfred is often
 * opened over plain http on the LAN, so this falls back to selecting the text and copying that.
 */
export async function copyText(text: string, fallback?: HTMLElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection.
  }
  if (!fallback) return false;
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(fallback);
  selection?.removeAllRanges();
  selection?.addRange(range);
  const copied = document.execCommand("copy");
  return copied;
}

/** A value to paste somewhere else, such as a redirect address or a command. */
export function CopyField({
  value,
  label,
  multiline,
}: {
  value: string;
  label: string;
  multiline?: boolean;
}) {
  const textRef = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState<"yes" | "select" | null>(null);

  const copy = async () => {
    const done = await copyText(value, textRef.current);
    setCopied(done ? "yes" : "select");
    window.setTimeout(() => setCopied(null), 2200);
  };

  return (
    <div className="border-border bg-background/50 group/copy relative mt-2 flex items-start gap-2 rounded-lg border py-2 ps-3 pe-2">
      <code
        ref={textRef}
        className={cn(
          "min-w-0 flex-1 font-mono text-[12.5px] leading-relaxed select-all",
          multiline ? "whitespace-pre-wrap" : "[overflow-wrap:anywhere]",
        )}
      >
        {value}
      </code>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${label.toLowerCase()}`}
        className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2"
      >
        {copied === "yes" ? (
          <>
            <CheckIcon className="text-verdigris size-3.5" /> Copied
          </>
        ) : copied === "select" ? (
          "Selected, press Ctrl+C"
        ) : (
          <>
            <CopyIcon className="size-3.5" /> Copy
          </>
        )}
      </button>
    </div>
  );
}
