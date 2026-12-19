import type { WebSearchToolResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { SearchIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { IconStack, Quoted, Reveal, SiteIcon, staggerItem, ToolRow } from "./parts";
import { hostOf } from "./sources";

type Args = { query?: string; count?: number };

const PROVIDER_NAMES: Record<NonNullable<WebSearchToolResult["provider"]>, string> = {
  searxng: "the web",
  brave: "the web",
  tavily: "the web",
  wikipedia: "Wikipedia",
};

export const WebSearchCard: ToolCallMessagePartComponent<Args, WebSearchToolResult> = ({
  args,
  result,
  status,
}) => {
  const [open, setOpen] = useState(false);
  const query = args?.query ?? "";

  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow icon={<SearchIcon />} busy={!stopped} open={false} onToggle={() => {}} disabled>
          {stopped ? "Search stopped" : "Searching for"} {query && <Quoted>{query}</Quoted>}
        </ToolRow>
      </div>
    );
  }

  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<SearchIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Search failed: {result.error}</span>
        </ToolRow>
      </div>
    );
  }

  const hits = result.results ?? [];
  const where = result.provider ? PROVIDER_NAMES[result.provider] : "the web";
  return (
    <div className="my-1">
      <ToolRow
        icon={<SearchIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!hits.length}
        trailing={
          <>
            <IconStack urls={hits.map((hit) => hit.url)} />
            <span className="tabular-nums">
              {hits.length === 1 ? "1 result" : `${hits.length} results`}
            </span>
          </>
        }
      >
        Searched {where} for <Quoted>{result.query || query}</Quoted>
      </ToolRow>
      <Reveal open={open}>
        <ol className="border-border ms-2 mt-1 mb-2 space-y-0.5 border-s ps-4">
          {hits.map((hit, i) => (
            <motion.li key={hit.url} {...staggerItem(i)}>
              <a
                href={hit.url}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:bg-accent/60 group/hit -mx-2 block rounded-lg px-2 py-1.5 transition-colors"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <SiteIcon url={hit.url} />
                  <span className="text-foreground group-hover/hit:text-brass min-w-0 truncate text-sm font-medium transition-colors">
                    {hit.title}
                  </span>
                  <span className="text-muted-foreground shrink-0 text-xs">{hostOf(hit.url)}</span>
                </span>
                {hit.snippet && (
                  <span className="text-muted-foreground mt-0.5 line-clamp-2 ps-6 text-[13px] leading-snug">
                    {hit.snippet}
                  </span>
                )}
              </a>
            </motion.li>
          ))}
        </ol>
        {result.provider === "wikipedia" && (
          <p className="text-muted-foreground ms-2 mb-2 border-s border-transparent ps-4 text-xs">
            Only Wikipedia was searched, because no search engine is set up. Add SearXNG, Brave or
            Tavily in Settings to search the whole web.
          </p>
        )}
      </Reveal>
    </div>
  );
};
