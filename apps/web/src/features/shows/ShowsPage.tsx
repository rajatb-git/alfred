import type {
  ShowFound,
  ShowRating,
  ShowStatus,
  ShowSuggestion,
  ShowsState,
  ShowView,
} from "@alfred/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  HeartIcon,
  type LucideIcon,
  RefreshCwIcon,
  SearchIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { AlfredMark } from "@/components/alfred/AlfredMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useShows } from "@/features/connections/queries";
import { NoDevices } from "@/features/notifications/NoDevices";
import { Field, Fold } from "@/features/settings/parts";
import { Reveal } from "@/features/tools/web/parts";
import { openInPlace, showChat } from "@/features/trips/route";
import { useLivelyList } from "@/hooks/use-lively-list";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { Poster } from "./Poster";

const STATUSES: { status: ShowStatus; name: string }[] = [
  { status: "want", name: "Want to watch" },
  { status: "watching", name: "Watching" },
  { status: "watched", name: "Seen" },
  { status: "stopped", name: "Stopped" },
];
const RATINGS: { rating: ShowRating; name: string; Icon: LucideIcon }[] = [
  { rating: "loved", name: "Loved it", Icon: HeartIcon },
  { rating: "liked", name: "Liked it", Icon: ThumbsUpIcon },
  { rating: "disliked", name: "Not for me", Icon: ThumbsDownIcon },
];

const suggestionsKey = [...queryKeys.shows, "suggestions"];

type Change = {
  status?: ShowStatus;
  rating?: ShowRating;
  /** Null when they haven't seen any of it. */
  seen?: { season: number; episode?: number } | null;
  sawNext?: true;
};
type Request = { path: string; init: RequestInit };

/** Changes one of them, or adds or removes it, and keeps the list that comes back. */
function useChange() {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: ({ path, init }: Request & { undo?: Request & { says: string } }) =>
      api<ShowsState>(`/api/shows${path}`, init),
    onSuccess: (state, { undo }) => {
      client.setQueryData(queryKeys.shows, state);
      void client.invalidateQueries({ queryKey: suggestionsKey });
      if (!undo) return;
      toast(undo.says, {
        duration: 10_000,
        action: { label: "Undo", onClick: () => change.mutate(undo) },
      });
    },
    onError: (error) => toast.error(error.message),
  });
  return change;
}

const factsOf = ({
  kind,
  genres,
  minutes,
}: {
  kind: ShowFound["kind"];
  genres: string[];
  minutes?: number;
}) =>
  [kind === "film" ? "Film" : "Series", ...genres.slice(0, 2), minutes && `${minutes} min`]
    .filter(Boolean)
    .join(", ");

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="text-foreground text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Rate({ show, onRate }: { show: ShowView; onRate: (rating: ShowRating) => void }) {
  return (
    <fieldset className="flex flex-wrap gap-1.5">
      <legend className="sr-only">What did you think of {show.title}?</legend>
      {RATINGS.map(({ rating, name, Icon }) => (
        <Button
          key={rating}
          size="sm"
          variant="outline"
          aria-pressed={show.rating === rating}
          className={cn("font-normal", show.rating === rating && "border-brass text-brass")}
          onClick={() => onRate(rating)}
        >
          <Icon className={cn(show.rating === rating && "fill-current")} />
          {name}
        </Button>
      ))}
    </fieldset>
  );
}

/** One of them, with where they are and what they'd most likely press. It opens to the rest. */
function ShowRow({ show }: { show: ShowView }) {
  const change = useChange();
  const [open, setOpen] = useState(false);
  const { seen, upNext, facts } = show;
  const [season, setSeason] = useState("");
  const [episode, setEpisode] = useState("");
  const path = `/${show.id}`;
  /** With what it says when it's done, it can be undone, as a wrong tap takes the title elsewhere. */
  const patch = (body: Change, says?: string) =>
    change.mutate({
      path,
      init: jsonBody(body, "PATCH"),
      undo: says
        ? { says, path, init: jsonBody({ status: show.status, seen: seen ?? null }, "PATCH") }
        : undefined,
    });
  const move = (status: ShowStatus) =>
    patch(
      { status },
      `Moved ${show.title} to ${STATUSES.find((one) => one.status === status)?.name}`,
    );
  const place = (event: FormEvent) => {
    event.preventDefault();
    patch(
      {
        status: "watching",
        seen: { season: Number(season), ...(episode && { episode: Number(episode) }) },
      },
      `Changed where you are with ${show.title}`,
    );
  };
  return (
    <li className="border-border/70 border-b py-3.5 last:border-b-0">
      <div className="flex gap-4">
        <Poster show={show} className="w-16 sm:w-20" />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${show.title}, change or see more`}
            onClick={() => setOpen(!open)}
            className="focus-visible:ring-ring flex w-full items-start gap-2 rounded-md text-left outline-none focus-visible:ring-2"
          >
            <span className="font-display text-foreground min-w-0 flex-1 text-xl leading-tight font-medium">
              {show.title}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "text-muted-foreground mt-1 size-4 shrink-0 transition-transform motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
          </button>
          <p className="text-muted-foreground mt-0.5 text-sm">{show.says}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {upNext && show.status !== "want" && show.status !== "stopped" && (
              <Button
                size="sm"
                variant="outline"
                disabled={change.isPending}
                onClick={() =>
                  patch({ sawNext: true }, `Seen episode ${upNext.episode} of ${show.title}`)
                }
              >
                <CheckIcon />
                Seen episode {upNext.episode}
              </Button>
            )}
            {show.status === "want" && (
              <Button
                size="sm"
                variant="outline"
                disabled={change.isPending}
                onClick={() => move(show.kind === "film" ? "watched" : "watching")}
              >
                <CheckIcon />
                {show.kind === "film" ? "Seen it" : "Started it"}
              </Button>
            )}
            {show.status === "watched" && !show.rating && (
              <Rate show={show} onRate={(rating) => patch({ rating })} />
            )}
            {show.status === "watched" && (
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                disabled={change.isPending}
                onClick={() => move("want")}
              >
                Haven't seen it
              </Button>
            )}
          </div>
        </div>
      </div>
      <Reveal open={open}>
        <div className="space-y-4 pt-4 text-sm">
          {show.overview && (
            <p className="text-foreground/85 max-w-prose leading-relaxed">{show.overview}</p>
          )}
          <p className="text-muted-foreground">
            {factsOf({ kind: show.kind, ...facts })}
            {show.year && `, ${show.year}`}
          </p>
          <fieldset className="flex flex-wrap gap-1.5">
            <legend className="sr-only">Where you are with {show.title}</legend>
            {STATUSES.filter(({ status }) => show.kind === "series" || status !== "watching").map(
              ({ status, name }) => (
                <Button
                  key={status}
                  size="sm"
                  variant={show.status === status ? "secondary" : "ghost"}
                  aria-pressed={show.status === status}
                  disabled={change.isPending}
                  onClick={() => move(status)}
                >
                  {name}
                </Button>
              ),
            )}
          </fieldset>
          {show.kind === "series" && (
            <form onSubmit={place} className="flex flex-wrap items-end gap-2">
              <Field label="Season I've seen">
                {(id) => (
                  <Input
                    id={id}
                    required
                    type="number"
                    min={1}
                    max={facts.seasons.at(-1)?.number}
                    inputMode="numeric"
                    className="w-28"
                    placeholder={seen && `${seen.season}`}
                    value={season}
                    onChange={(e) => setSeason(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Up to episode">
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={1}
                    inputMode="numeric"
                    className="w-28"
                    placeholder={seen ? `${seen.episode}` : "All of it"}
                    value={episode}
                    onChange={(e) => setEpisode(e.target.value)}
                  />
                )}
              </Field>
              <Button type="submit" variant="outline" disabled={change.isPending}>
                Save
              </Button>
            </form>
          )}
          <Rate show={show} onRate={(rating) => patch({ rating })} />
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => change.mutate({ path: `/${show.id}`, init: { method: "DELETE" } })}
          >
            Take it off the list
          </Button>
        </div>
      </Reveal>
    </li>
  );
}

function ShowList({ shows }: { shows: ShowView[] }) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-1">
      {shows.map((show) => (
        <ShowRow key={show.id} show={show} />
      ))}
    </ul>
  );
}

/** Finds a film or series by its name, and adds it where it belongs. */
function AddShow({ known }: { known: string[] }) {
  const id = useId();
  const change = useChange();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  // Not for every letter.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  const { data: found, error } = useQuery({
    queryKey: [...queryKeys.shows, "search", query],
    queryFn: () => api<ShowFound[]>(`/api/shows/search?${new URLSearchParams({ q: query })}`),
    enabled: query.length > 1,
    staleTime: 5 * 60_000,
  });
  const add = ({ kind, tmdbId, title }: ShowFound, status: ShowStatus) =>
    change.mutate(
      {
        path: "",
        init: jsonBody({ kind, tmdbId, status }),
        undo: {
          says: `Added ${title} to ${STATUSES.find((one) => one.status === status)?.name}`,
          path: `/${kind}-${tmdbId}`,
          init: { method: "DELETE" },
        },
      },
      { onSuccess: () => setText("") },
    );
  const isShown = query.length > 1 && text.trim().length > 1;
  return (
    <div className="mt-6">
      <label htmlFor={id} className="sr-only">
        Add a film or series
      </label>
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2"
        />
        <Input
          id={id}
          type="search"
          autoComplete="off"
          className="h-11 rounded-xl ps-10"
          placeholder="Add a film or series"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      {isShown && error && <p className="text-rose mt-3 text-sm">{error.message}</p>}
      {isShown && found && (
        <ul
          aria-label="Found"
          className="glass-strong border-glass-border mt-2 rounded-2xl border px-4"
        >
          {found.length === 0 && (
            <li className="text-muted-foreground py-3 text-sm">Nothing by that name.</li>
          )}
          {found.map((show) => (
            <li
              key={`${show.kind}-${show.tmdbId}`}
              className="border-border/70 flex items-center gap-3 border-b py-2.5 last:border-b-0"
            >
              <Poster show={show} className="w-10" />
              <div className="min-w-0 flex-1 text-sm">
                <p className="text-foreground">{show.title}</p>
                <p className="text-muted-foreground">
                  {show.kind === "film" ? "Film" : "Series"}
                  {show.year && `, ${show.year}`}
                </p>
                {known.includes(`${show.kind}-${show.tmdbId}`) ? (
                  <p className="text-verdigris mt-1">On your list</p>
                ) : (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {STATUSES.filter(
                      ({ status }) =>
                        status !== "stopped" && (show.kind === "series" || status !== "watching"),
                    ).map(({ status, name }) => (
                      <Button
                        key={status}
                        size="sm"
                        variant="outline"
                        aria-label={`${name}: ${show.title}${show.year ? `, ${show.year}` : ""}`}
                        disabled={change.isPending}
                        onClick={() => add(show, status)}
                      >
                        {name}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What they may like, side by side, each with why. */
function Suggestions() {
  const change = useChange();
  /** Shown already, when they asked for others. */
  const [skip, setSkip] = useState<string[]>([]);
  const { data, error, isPending, isFetching } = useQuery({
    queryKey: [...suggestionsKey, skip],
    queryFn: () =>
      api<ShowSuggestion[]>(
        `/api/shows/suggestions${skip.length ? `?${new URLSearchParams({ skip: skip.join() })}` : ""}`,
      ),
    staleTime: 10 * 60_000,
    // The ones before stay until the others are there.
    placeholderData: keepPreviousData,
  });
  if (error) return <p className="text-rose mt-1.5 text-sm">{error.message}</p>;
  if (isPending) {
    return (
      <p role="status" className="text-muted-foreground mt-3 flex items-center gap-3 text-sm">
        <AlfredMark size={24} isWorking />
        Looking for something you'd like
      </p>
    );
  }
  if (!data.length && !skip.length) {
    return (
      <p className="text-muted-foreground mt-1.5 text-sm">
        Add a few you've seen, and say which ones you loved. Then Alfred has something to go by.
      </p>
    );
  }
  return (
    <>
      {data.length === 0 && (
        <p className="text-muted-foreground mt-1.5 text-sm">
          That's all for now. Rate more of what you've seen, and there's more to go by.
        </p>
      )}
      <ul className="scrollbar-thin -mx-4 mt-3 flex snap-x gap-4 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0">
        {data.map((show) => (
          <li key={show.id} className="flex w-40 shrink-0 snap-start flex-col text-sm">
            <Poster show={show} className="w-40" />
            <p className="font-display text-foreground mt-2 text-lg leading-tight font-medium">
              {show.title}
            </p>
            <p className="text-muted-foreground mt-0.5">{factsOf(show)}</p>
            <p className="text-foreground/85 mt-1 flex-1">
              {show.why}
              {show.services[0] && (
                <span className={cn(show.isOnTheirs && "text-verdigris")}>
                  {" "}
                  On {show.services[0]}.
                </span>
              )}
            </p>
            <div className="mt-2 flex flex-col items-start gap-1.5">
              <Button
                size="sm"
                variant="outline"
                aria-label={`Want to watch ${show.title}`}
                disabled={change.isPending}
                onClick={() =>
                  change.mutate({
                    path: "",
                    init: jsonBody({ kind: show.kind, tmdbId: show.tmdbId, status: "want" }),
                  })
                }
              >
                Want to watch
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                aria-label={`Don't suggest ${show.title}`}
                disabled={change.isPending}
                onClick={() =>
                  change.mutate({
                    path: "/settings",
                    init: jsonBody({ dismiss: show.id }, "PUT"),
                  })
                }
              >
                Not interested
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="outline"
        className="mt-2"
        disabled={isFetching}
        onClick={() => setSkip(data.length ? [...skip, ...data.map(({ id }) => id)] : [])}
      >
        <RefreshCwIcon className={cn(isFetching && "animate-spin motion-reduce:animate-none")} />
        {data.length ? "Show me others" : "Start again"}
      </Button>
    </>
  );
}

/** Which streaming services they have, so that those come first. */
function Services({ theirs }: { theirs: string[] }) {
  const change = useChange();
  const { data } = useQuery({
    queryKey: [...queryKeys.shows, "services"],
    queryFn: () => api<string[]>("/api/shows/services"),
    staleTime: Number.POSITIVE_INFINITY,
  });
  return (
    <Fold
      title="Your streaming services"
      status={theirs.length ? theirs.join(", ") : "Pick them, and what's on them comes first"}
      isOn={theirs.length > 0}
    >
      <div className="flex flex-wrap gap-2">
        {[...new Set([...theirs, ...(data ?? [])])].map((name) => {
          const isTheirs = theirs.includes(name);
          return (
            <Button
              key={name}
              size="sm"
              variant="outline"
              aria-pressed={isTheirs}
              className={cn("font-normal", isTheirs && "border-verdigris text-verdigris")}
              disabled={change.isPending}
              onClick={() =>
                change.mutate({
                  path: "/settings",
                  init: jsonBody(
                    {
                      services: isTheirs ? theirs.filter((one) => one !== name) : [...theirs, name],
                    },
                    "PUT",
                  ),
                })
              }
            >
              {isTheirs && <CheckIcon />}
              {name}
            </Button>
          );
        })}
      </div>
    </Fold>
  );
}

/** The films and series they watch: what's next, what's coming, and what they may like. */
export function ShowsPage() {
  const id = useId();
  const { data, error } = useShows();
  const change = useChange();
  const shows = data?.shows ?? [];
  const isOn = (show: ShowView) =>
    show.status === "watching" || (show.status === "watched" && show.waiting > 0);
  const next = shows.filter((show) => isOn(show) && show.waiting > 0);
  const upToDate = shows.filter((show) => isOn(show) && !show.waiting);
  const wanted = shows.filter(({ status }) => status === "want");
  const done = shows.filter((show) => !isOn(show) && show.status !== "want");
  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-4 pt-4 pb-20 sm:px-8 md:pt-14">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground mb-4 -ms-2"
          onClick={showChat}
        >
          <ArrowLeftIcon />
          Back to the chat
        </Button>
        {error && <p className="text-rose text-sm">Couldn't load your list: {error.message}</p>}
        {data && (
          <article className="cascade">
            <h1 className="font-display text-foreground text-4xl leading-tight font-medium">
              What to watch
            </h1>
            {!data.connected ? (
              <p className="text-muted-foreground mt-3 max-w-prose leading-relaxed">
                Keep the films and series you watch, and Alfred tells you when there's a new episode
                or season, and what you may like next. He looks them up at TMDB, which is free but
                wants a key of your own.{" "}
                <a
                  href="/settings/connections"
                  onClick={openInPlace}
                  className="text-foreground underline underline-offset-4"
                >
                  Add a TMDB key
                </a>
              </p>
            ) : (
              <>
                <p className="text-muted-foreground mt-1 text-sm">
                  Or just tell Alfred: “We finished season 2 of The Bear, loved it”.
                </p>
                <AddShow known={shows.map((show) => show.id)} />
                {data.error && (
                  <p className="text-rose mt-4 text-sm">The last look didn't work: {data.error}</p>
                )}
                {next.length > 0 && (
                  <Part title="Up next">
                    <ShowList shows={next} />
                  </Part>
                )}
                {upToDate.length > 0 && (
                  <Part title="Up to date">
                    <ShowList shows={upToDate} />
                  </Part>
                )}
                <Part title="You may like">
                  <Suggestions />
                </Part>
                {wanted.length > 0 && (
                  <Part title="Want to watch">
                    <ShowList shows={wanted} />
                  </Part>
                )}
                <div className="border-border/70 mt-9 border-t">
                  {done.length > 0 && (
                    <Fold
                      title="Seen or stopped"
                      status={done.length === 1 ? "1 title" : `${done.length} titles`}
                    >
                      <ShowList shows={done} />
                    </Fold>
                  )}
                  <Services theirs={data.services} />
                </div>
                <div className="mt-6 flex items-center gap-3 text-sm">
                  <Switch
                    id={id}
                    checked={data.notify}
                    disabled={change.isPending}
                    onCheckedChange={(notify) =>
                      change.mutate({ path: "/settings", init: jsonBody({ notify }, "PUT") })
                    }
                  />
                  <label htmlFor={id}>
                    Notify me of new episodes, new seasons and films I can watch now
                  </label>
                </div>
                {data.notify && <NoDevices so="this reaches nobody" />}
                <p className="text-muted-foreground mt-8 text-xs leading-relaxed">
                  This product uses the TMDB API but is not endorsed or certified by TMDB. Where to
                  watch comes from JustWatch.
                </p>
              </>
            )}
          </article>
        )}
      </div>
    </div>
  );
}
