import type { ShowSuggestResult, ShowsListResult, ShowUpdateResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { ClapperboardIcon } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { Poster } from "@/features/shows/Poster";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { openInPlace } from "@/features/trips/route";
import { queryClient, queryKeys } from "@/lib/query";

const icon = <ClapperboardIcon />;

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <ClapperboardIcon className="size-3.5" />
        <a href="/shows" onClick={openInPlace} className="underline-offset-4 hover:underline">
          {title}
        </a>
      </p>
      <ul className="mt-2">{children}</ul>
    </section>
  );
}

const row = "border-border/70 flex gap-3 border-b py-2.5 text-sm last:border-b-0";

/** shows_list: what they watch, and where they are with it. */
export const ShowsCard: ToolCallMessagePartComponent<Record<string, unknown>, ShowsListResult> = ({
  result,
  status,
}) => {
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at what you watch
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  if (!result.shows?.length) return <Line icon={icon}>Nothing on your list yet</Line>;
  return (
    <Card title="What you watch">
      {result.shows.slice(0, 8).map((show) => (
        <li key={show.id} className={row}>
          <Poster show={show} className="w-10" />
          <div className="min-w-0">
            <p className="text-foreground">{show.title}</p>
            <p className="text-muted-foreground">{show.says}</p>
          </div>
        </li>
      ))}
    </Card>
  );
};

/** shows_update: what was written down, or which one they may mean. */
export const ShowUpdateCard: ToolCallMessagePartComponent<
  Record<string, unknown>,
  ShowUpdateResult
> = ({ result, status }) => {
  // The page may be open behind this chat.
  useEffect(() => {
    if (result) void queryClient.invalidateQueries({ queryKey: queryKeys.shows });
  }, [result]);
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Writing it down
      </Waiting>
    );
  }
  const { show, removed, choices, error } = result;
  if (choices) return <Line icon={icon}>More than one fits, so nothing is written down yet</Line>;
  if (error) return <Problem icon={icon}>{error}</Problem>;
  if (removed) return <Line icon={icon}>{removed} is off your list</Line>;
  if (!show) return null;
  return (
    <Card title="Written down">
      <li className={row}>
        <Poster show={show} className="w-10" />
        <div className="min-w-0">
          <p className="text-foreground">{show.title}</p>
          <p className="text-muted-foreground">{show.says}</p>
        </div>
      </li>
    </Card>
  );
};

/** shows_suggest: what they may like, with why. */
export const ShowSuggestCard: ToolCallMessagePartComponent<
  Record<string, unknown>,
  ShowSuggestResult
> = ({ result, status }) => {
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking for something you'd like
      </Waiting>
    );
  }
  if (!result.suggestions?.length) return <Line icon={icon}>Nothing to go by yet</Line>;
  return (
    <Card title="You may like">
      {result.suggestions.slice(0, 5).map((show) => (
        <li key={show.id} className={row}>
          <Poster show={show} className="w-10" />
          <div className="min-w-0">
            <p className="text-foreground">
              {show.title}
              {show.year && <span className="text-muted-foreground"> ({show.year})</span>}
            </p>
            <p className="text-muted-foreground">
              {show.why}
              {show.services[0] && ` On ${show.services[0]}.`}
            </p>
          </div>
        </li>
      ))}
    </Card>
  );
};
