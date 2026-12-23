import type { TripRecord, TripSection, TripWeather } from "@alfred/shared";
import { useAui } from "@assistant-ui/react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CloudFogIcon,
  CloudIcon,
  CloudLightningIcon,
  CloudRainIcon,
  CloudSnowIcon,
  CloudSunIcon,
  LoaderIcon,
  MessageCircleIcon,
  MoreHorizontalIcon,
  SparklesIcon,
  SunIcon,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { focusComposerEnd } from "@/features/composer/ComposerPopovers";
import { Prose } from "@/features/tools/google/parts";
import { hostOf } from "@/features/tools/web/sources";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { uploadUrl } from "@/runtime/attachment-adapter";
import { asDate, countdown, dateRange, degrees, mapUrl } from "./format";
import { useTripChange } from "./queries";
import { closeTrips, openTrips } from "./route";
import { TripDays } from "./TripDays";
import { TripQuestions } from "./TripQuestions";
import { TripForm } from "./TripsView";

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h2 className="font-display text-foreground flex-1 text-2xl font-medium">{children}</h2>
);

/** The top of the page: the place's photo with the trip's name over it. */
function Hero({ trip }: { trip: TripRecord }) {
  const { photo } = trip.page;
  return (
    <header className="relative flex h-72 flex-col justify-end overflow-hidden rounded-3xl bg-[#143039] p-6 text-white sm:h-88 sm:p-8">
      {photo && (
        <img
          src={uploadUrl(photo.uploadId)}
          alt={trip.destination}
          className="absolute inset-0 size-full object-cover"
        />
      )}
      <span
        aria-hidden
        className="absolute inset-0 bg-linear-to-t from-[#0b1c21]/90 via-[#0b1c21]/45 to-transparent"
      />
      <p className="relative">{countdown(trip)}</p>
      <h1 className="font-display relative text-5xl leading-none font-medium sm:text-6xl">
        {trip.title}
      </h1>
      <p className="relative mt-3 text-white/90">
        {trip.destination !== trip.title && `${trip.destination}. `}
        {dateRange(trip)}
      </p>
      {photo && (
        <a
          href={photo.credit}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute end-4 top-4 rounded-full bg-[#0b1c21]/60 px-2.5 py-1 text-xs text-white/90 hover:text-white"
        >
          Photo from Wikipedia
        </a>
      )}
    </header>
  );
}

/** The WMO weather codes that Open-Meteo uses, as a picture and a word. */
function skyOf(code: number) {
  if (code === 0) return { Icon: SunIcon, word: "Clear" };
  if (code <= 2) return { Icon: CloudSunIcon, word: "Some sun" };
  if (code === 3) return { Icon: CloudIcon, word: "Cloudy" };
  if (code <= 48) return { Icon: CloudFogIcon, word: "Fog" };
  if (code >= 95) return { Icon: CloudLightningIcon, word: "Storms" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { Icon: CloudSnowIcon, word: "Snow" };
  }
  return { Icon: CloudRainIcon, word: "Rain" };
}

function Weather({ weather }: { weather: TripWeather }) {
  return (
    <section aria-label="Weather" className="mt-8">
      <ul className="flex [scrollbar-width:thin] gap-6 overflow-x-auto pb-2">
        {weather.days.map(({ day, high, low, rain, code }) => {
          const { Icon, word } = skyOf(code);
          return (
            <li key={day} className="shrink-0 text-center text-sm">
              <p className="text-muted-foreground">
                {asDate(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}
              </p>
              <Icon role="img" aria-label={word} className="text-brass mx-auto my-1.5 size-6" />
              <p className="text-foreground tabular-nums">
                {degrees(high)} <span className="text-muted-foreground">{degrees(low)}</span>
              </p>
              {rain !== undefined && rain >= 20 && (
                <p className="text-muted-foreground text-xs">{rain}% rain</p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-muted-foreground mt-1 text-xs">
        {weather.usual
          ? "How it was on these days last year, as it's too early for a forecast. "
          : ""}
        <a
          href="https://open-meteo.com"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2"
        >
          Weather from Open-Meteo
        </a>
      </p>
    </section>
  );
}

function Checklist({ trip, section }: { trip: TripRecord; section: TripSection }) {
  const change = useTripChange();
  const [text, setText] = useState("");
  // A tick shows at once, rather than when the server has it.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const items = (section.items ?? []).map((item) => ({
    ...item,
    done: ticks[item.id] ?? item.done,
  }));
  const path = `/${trip.id}/sections/${section.id}/items`;
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    change.mutate({ path, init: jsonBody({ title: text.trim() }) });
    setText("");
  };
  return (
    <>
      <p className="text-muted-foreground text-sm">
        {items.filter((item) => item.done).length} of {items.length} done
      </p>
      <ul className="mt-3 gap-x-8 sm:columns-2">
        {items.map((item) => (
          <li key={item.id} className="break-inside-avoid py-1">
            <label className="flex items-start gap-2.5">
              <input
                type="checkbox"
                checked={Boolean(item.done)}
                onChange={(e) => {
                  const done = e.target.checked;
                  setTicks((all) => ({ ...all, [item.id]: done }));
                  change.mutate(
                    { path, init: jsonBody({ item: item.id, done }) },
                    { onError: () => setTicks((all) => ({ ...all, [item.id]: !done })) },
                  );
                }}
                className="accent-brass mt-1 size-4 shrink-0"
              />
              <span className={cn(item.done && "text-muted-foreground line-through")}>
                {item.title}
                {item.text && (
                  <span className="text-muted-foreground block text-sm">{item.text}</span>
                )}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 flex max-w-sm gap-2">
        <Input
          value={text}
          maxLength={120}
          onChange={(e) => setText(e.target.value)}
          aria-label={`Add to ${section.title}`}
          placeholder="Add something"
        />
        <Button type="submit" variant="outline" disabled={!text.trim()}>
          Add
        </Button>
      </form>
    </>
  );
}

function Section({ trip, section }: { trip: TripRecord; section: TripSection }) {
  const change = useTripChange();
  const items = section.items ?? [];
  const city = trip.destination.split(",")[0];
  return (
    <section aria-label={section.title} className="group/section mt-12">
      <div className="mb-3 flex items-baseline gap-3">
        <Heading>{section.title}</Heading>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground opacity-0 transition-opacity group-hover/section:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          onClick={() =>
            change.mutate({
              path: `/${trip.id}/sections/${section.id}`,
              init: { method: "DELETE" },
            })
          }
        >
          Remove
          <span className="sr-only"> {section.title}</span>
        </Button>
      </div>
      {section.kind === "checklist" && <Checklist trip={trip} section={section} />}
      {section.kind === "text" && (
        <Prose markdown={section.text ?? ""} className="max-w-prose text-base" />
      )}
      {section.kind === "facts" && (
        <dl className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
          {items.map((item) => (
            <div key={item.id}>
              <dt className="text-foreground font-medium">{item.title}</dt>
              <dd className="text-muted-foreground mt-1 leading-relaxed">
                {item.text}
                {item.url && <Source url={item.url} />}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {section.kind === "places" && (
        <ul className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.id} className="border-brass/50 border-s-2 ps-4">
              <h3 className="text-foreground text-lg leading-snug font-medium">{item.title}</h3>
              {item.text && (
                <p className="text-muted-foreground mt-1 leading-relaxed">{item.text}</p>
              )}
              <p className="mt-1.5 text-sm">
                <a
                  href={mapUrl(`${item.title}, ${city}`)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brass underline-offset-4 hover:underline"
                >
                  Map<span className="sr-only"> of {item.title}</span>
                </a>
                {item.url && <Source url={item.url} />}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const Source = ({ url }: { url: string }) => (
  <a
    href={url}
    target="_blank"
    rel="noopener noreferrer"
    className="text-muted-foreground ms-3 text-sm underline-offset-4 hover:underline"
  >
    {hostOf(url)}
  </a>
);

/** Has Alfred write the page, or write it again, with what the owner wants from the trip. */
function BuildForm({ trip }: { trip: TripRecord }) {
  const change = useTripChange();
  const [wishes, setWishes] = useState(trip.page.wishes ?? "");
  const again = Boolean(trip.page.builtAt);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        change.mutate({ path: `/${trip.id}/build`, init: jsonBody({ wishes }) });
      }}
      className="glass-strong mt-12 rounded-2xl p-5"
    >
      <Heading>{again ? "Change this page" : "Let Alfred build this page"}</Heading>
      <p className="text-muted-foreground mt-1.5 max-w-prose text-sm leading-relaxed">
        {again
          ? "Alfred writes its own sections again. Your bookings, what you ticked or added, and sections you asked for in a chat stay."
          : "Alfred looks the place up and adds a photo, the weather, places to see and eat, ideas for each day, a packing list and good things to know. It takes a few minutes."}
      </p>
      <label htmlFor="trip-wishes" className="mt-4 block text-sm">
        What do you want from this trip? (optional)
      </label>
      <Textarea
        id="trip-wishes"
        rows={2}
        maxLength={1000}
        value={wishes}
        onChange={(e) => setWishes(e.target.value)}
        placeholder="We're bringing a toddler, love good food, and don't want to rush"
        className="mt-1.5"
      />
      <Button type="submit" className="mt-3" disabled={Boolean(trip.building) || change.isPending}>
        <SparklesIcon />
        {again ? "Build it again" : "Build the page"}
      </Button>
    </form>
  );
}

export function TripPage({ trip }: { trip: TripRecord }) {
  const aui = useAui();
  const client = useQueryClient();
  const change = useTripChange();
  const [editing, setEditing] = useState(false);
  const optionsRef = useFocusOnClose<HTMLButtonElement>(editing);
  const [removing, setRemoving] = useState(false);
  const { intro, weather, sections } = trip.page;

  const ask = async () => {
    closeTrips();
    await aui.threads().switchToNewThread();
    aui.composer().setText(`About my trip to ${trip.title}: `);
    focusComposerEnd();
  };
  const remove = async () => {
    try {
      await api(`/api/trips/${trip.id}`, { method: "DELETE" });
      openTrips();
      await client.invalidateQueries({ queryKey: queryKeys.trips });
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  return (
    <article>
      <Hero trip={trip} />
      <div className="mt-4 flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void ask()}>
          <MessageCircleIcon />
          Ask about this trip
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={optionsRef}
              variant="ghost"
              size="icon"
              className="text-muted-foreground size-8"
              aria-label="Options for this trip"
            >
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              Change name or dates
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
              Remove trip
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {editing && (
        <TripForm
          trip={trip}
          busy={change.isPending}
          onSave={(input) =>
            change.mutate(
              { path: `/${trip.id}`, init: jsonBody(input, "PATCH") },
              { onSuccess: () => setEditing(false) },
            )
          }
          onCancel={() => setEditing(false)}
        />
      )}
      {trip.building && (
        <p role="status" className="text-foreground mt-6 flex items-center gap-2.5">
          <LoaderIcon className="text-brass size-4 animate-spin motion-reduce:animate-none" />
          {trip.building}. You can leave this page; it carries on.
        </p>
      )}
      {trip.buildError && !trip.building && (
        <p role="alert" className="text-rose mt-6">
          {trip.buildError}
        </p>
      )}
      <TripQuestions questions={trip.questions ?? []} />
      {intro && (
        <p className="font-display text-foreground mt-8 max-w-prose text-2xl leading-snug">
          {intro}
        </p>
      )}
      {weather && <Weather weather={weather} />}
      <TripDays trip={trip} />
      {sections
        .filter((section) => section.kind !== "plan")
        .map((section) => (
          <Section key={section.id} trip={trip} section={section} />
        ))}
      <BuildForm trip={trip} />

      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {trip.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              The page and the bookings on it are deleted from Alfred. Nothing is cancelled with the
              airline or hotel.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
