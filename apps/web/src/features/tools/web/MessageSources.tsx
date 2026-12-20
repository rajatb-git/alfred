import { useAuiState } from "@assistant-ui/react";
import { motion } from "motion/react";
import { useMemo } from "react";
import { Source, SourceTitle } from "@/components/assistant-ui/elements/sources.aui";
import { SiteIcon } from "./parts";
import { canonicalUrl, citedUrls, collectSources, hostOf } from "./sources";

/** The pages a finished reply cites, gathered under it in the order they were cited. */
export function MessageSources() {
  const parts = useAuiState((s) => s.message.content);
  const running = useAuiState((s) => s.message.status?.type === "running");
  const cited = useMemo(() => {
    const text = parts.map((part) => (part.type === "text" ? part.text : "")).join("\n");
    const known = collectSources(parts);
    return citedUrls(text, known).map((c) => ({ ...c, source: known.get(canonicalUrl(c.url)) }));
  }, [parts]);

  if (running || !cited.length) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 3 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="mt-3 flex flex-wrap items-center gap-1.5"
      aria-label="Sources"
      role="list"
    >
      {cited.map(({ n, url, source }) => (
        <Source
          key={url}
          href={url}
          size="sm"
          role="listitem"
          className="hover:border-brass/40 hover:text-foreground rounded-full py-1 ps-1.5 pe-2.5"
        >
          <span className="text-brass min-w-3 text-center text-[11px] font-semibold tabular-nums">
            {n}
          </span>
          <SiteIcon url={url} className="size-3.5" />
          <SourceTitle className="max-w-44">{source?.title ?? hostOf(url)}</SourceTitle>
        </Source>
      ))}
    </motion.div>
  );
}
