import type { DeepResearchToolResult } from "@alfred/shared";
import { ExternalLinkIcon } from "lucide-react";
import { motion } from "motion/react";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useBackCloses } from "@/hooks/use-back-closes";
import { SiteIcon, staggerItem } from "./parts";
import { hostOf, plainText } from "./sources";

/** The notes behind a research answer: the searches, every source with its excerpt, and misses. */
export function SourcesSheet({
  open,
  onOpenChange,
  result,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  result: DeepResearchToolResult;
}) {
  useBackCloses(open, () => onOpenChange(false));
  const failed = result.failed ?? [];
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="glass-strong w-full gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-border border-b px-5 pt-5 pb-4">
          <SheetTitle className="font-display text-2xl font-medium">Sources</SheetTitle>
          <SheetDescription className="text-sm leading-snug">{result.question}</SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="px-5 py-4">
            {result.queries?.length ? (
              <section aria-label="Searches" className="mb-5">
                <h3 className="text-muted-foreground mb-2 text-xs font-medium">
                  Alfred searched for
                </h3>
                <ul className="flex flex-wrap gap-1.5">
                  {result.queries.map((query) => (
                    <li
                      key={query}
                      className="bg-secondary text-secondary-foreground rounded-full px-2.5 py-1 text-xs"
                    >
                      {query}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <ol className="divide-border divide-y">
              {result.sources.map((source, i) => (
                <motion.li key={source.url} {...staggerItem(i)} className="flex gap-3 py-3.5">
                  <span className="text-brass w-5 shrink-0 pt-px text-end text-sm font-medium tabular-nums">
                    {source.n}
                  </span>
                  <div className="min-w-0 flex-1">
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group/src text-foreground hover:text-brass flex items-start gap-2 text-sm leading-snug font-medium transition-colors"
                    >
                      <SiteIcon url={source.url} className="mt-0.5" />
                      <span className="min-w-0 flex-1">{source.title}</span>
                      <ExternalLinkIcon
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0 opacity-0 transition-opacity group-hover/src:opacity-60"
                      />
                    </a>
                    <p className="text-muted-foreground mt-0.5 ps-6 text-xs">
                      {hostOf(source.url)}
                    </p>
                    {source.excerpt && (
                      <p className="text-muted-foreground mt-2 line-clamp-6 ps-6 text-[13px] leading-relaxed whitespace-pre-line">
                        {plainText(source.excerpt).replace(/\n{2,}/g, "\n")}
                      </p>
                    )}
                  </div>
                </motion.li>
              ))}
            </ol>
            {failed.length ? (
              <section aria-label="Pages Alfred couldn't read" className="mt-5">
                <h3 className="text-muted-foreground mb-2 text-xs font-medium">
                  {failed.length === 1
                    ? "One page couldn't be read"
                    : `${failed.length} pages couldn't be read`}
                </h3>
                <ul className="space-y-1.5">
                  {failed.map((miss) => (
                    <li key={miss.url} className="text-muted-foreground flex gap-2 text-xs">
                      <SiteIcon url={miss.url} className="size-3.5 opacity-70" />
                      <span className="min-w-0">
                        <span className="text-foreground/80">{hostOf(miss.url)}</span> {miss.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
