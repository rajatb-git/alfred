import { useAuiState } from "@assistant-ui/react";
import { type ComponentProps, type ReactNode, useMemo } from "react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { cn } from "@/lib/utils";
import { SiteIcon } from "./parts";
import { canonicalUrl, collectSources, hostOf, isCitationLabel, plainText } from "./sources";

function textOf(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(textOf).join("");
  return "";
}

function CitationChip({ n, href }: { n: string; href: string }) {
  const parts = useAuiState((s) => s.message.content);
  const source = useMemo(() => collectSources(parts).get(canonicalUrl(href)), [parts, href]);
  const host = hostOf(href);
  const title = source?.title ?? host;
  return (
    <HoverCard openDelay={120} closeDelay={60}>
      <HoverCardTrigger asChild>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="citation-chip"
          aria-label={`Source ${n}: ${title}`}
        >
          {n}
        </a>
      </HoverCardTrigger>
      <HoverCardContent side="top" className="glass-strong w-76 rounded-xl p-3.5">
        <span className="text-muted-foreground flex items-center gap-2 text-xs">
          <SiteIcon url={href} className="size-3.5" />
          {host}
        </span>
        <span className="text-foreground mt-1.5 block text-sm leading-snug font-medium">
          {title}
        </span>
        {source?.detail && (
          <span className="text-muted-foreground mt-1.5 line-clamp-4 block text-xs leading-relaxed">
            {plainText(source.detail)}
          </span>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

/** Markdown links: a bare number pointing at the web is a citation; anything else stays a link. */
export function MarkdownLink({ className, href, children, ...props }: ComponentProps<"a">) {
  const label = textOf(children);
  if (href && /^https?:\/\//.test(href) && isCitationLabel(label)) {
    return <CitationChip n={label.trim()} href={href} />;
  }
  const external = href ? /^https?:\/\//.test(href) : false;
  return (
    <a
      className={cn(
        "aui-md-a text-primary hover:text-primary/80 underline underline-offset-2",
        className,
      )}
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...props}
    >
      {children}
    </a>
  );
}
