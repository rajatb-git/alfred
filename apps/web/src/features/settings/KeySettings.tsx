import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { Field, Fold, FormButtons } from "./parts";

type State = { connected: boolean };

/** A service that only needs a key of the owner's own. The key is checked before it's saved. */
function KeySettings({
  title,
  service,
  summary,
  path,
  queryKey,
  children,
}: {
  title: string;
  service: string;
  /** What it's for, while there's no key. */
  summary: string;
  path: string;
  queryKey: readonly string[];
  children: ReactNode;
}) {
  const client = useQueryClient();
  const state = useQuery({ queryKey, queryFn: () => api<State>(path) });
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);
  const [key, setKey] = useState("");
  const keep = (data: State) => {
    client.setQueryData(queryKey, data);
    void client.invalidateQueries({ queryKey: queryKeys.trips });
    void client.invalidateQueries({ queryKey: queryKeys.shows });
  };
  const save = useMutation({
    mutationFn: () => api<State>(path, jsonBody({ key }, "PUT")),
    onSuccess: (data) => {
      keep(data);
      setAdding(false);
      setKey("");
      toast.success(`Saved the ${service} key`);
    },
  });
  const remove = useMutation({
    mutationFn: () => api<State>(path, { method: "DELETE" }),
    onSuccess: keep,
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Fold
      title={title}
      status={state.data?.connected ? `A ${service} key is saved` : summary}
      isOn={state.data?.connected}
    >
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">{children}</p>
      {state.data?.connected ? (
        <div className="mt-3 flex items-center gap-3 text-sm">
          <p className="text-verdigris flex-1">A {service} key is saved.</p>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Remove the ${service} key`}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove the key
          </Button>
        </div>
      ) : adding ? (
        <form
          onSubmit={submit}
          data-escape-cancels
          onKeyDown={(e) => e.key === "Escape" && setAdding(false)}
          className="border-border bg-background/30 mt-4 rounded-xl border p-4"
        >
          <Field label={`${service} key`}>
            {(id) => (
              <Input
                id={id}
                type="password"
                required
                autoFocus
                value={key}
                onChange={(e) => setKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </Field>
          {save.isError && (
            <p role="alert" className="text-rose mt-3.5 text-sm leading-relaxed">
              {save.error.message}
            </p>
          )}
          <FormButtons busy={save.isPending} label="Save key" onCancel={() => setAdding(false)} />
        </form>
      ) : (
        <Button ref={addRef} variant="outline" className="mt-3" onClick={() => setAdding(true)}>
          Add a {service} key
        </Button>
      )}
    </Fold>
  );
}

const Link = ({ href, children }: { href: string; children: string }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="text-brass underline underline-offset-4"
  >
    {children}
  </a>
);

/** Drives with traffic, places nearby and YouTube, all with one Google key. */
export function TravelTimeSettings() {
  return (
    <KeySettings
      title="Maps and places"
      service="Google Maps"
      summary="Drives with traffic, places and videos"
      path="/api/travel-time"
      queryKey={queryKeys.travelTime}
    >
      Drives with traffic, places near you and what YouTube says about a video, all from Google with
      one key. In your Google Cloud project, turn on the{" "}
      <Link href="https://console.cloud.google.com/apis/library/routes.googleapis.com">
        Routes API
      </Link>
      , the{" "}
      <Link href="https://console.cloud.google.com/apis/library/places.googleapis.com">
        Places API (New)
      </Link>{" "}
      and the{" "}
      <Link href="https://console.cloud.google.com/apis/library/youtube.googleapis.com">
        YouTube Data API v3
      </Link>
      , and billing. Then make an API key that's limited to those three. Google charges past a free
      monthly amount for drives and places. Alfred only looks when you ask, or about every three
      minutes while a trip's page for the day is open.
    </KeySettings>
  );
}

/** Films and series, for the page with what to watch. */
export function ShowsSettings() {
  return (
    <KeySettings
      title="Films and series"
      service="TMDB"
      summary="New episodes, where to watch, and recommendations"
      path="/api/shows/key"
      queryKey={queryKeys.showsKey}
    >
      When new episodes and seasons come, which service has them, and what you may like next. Make a
      free account at <Link href="https://www.themoviedb.org/signup">TMDB</Link>, ask for a key for
      personal use under <Link href="https://www.themoviedb.org/settings/api">Settings, API</Link>,
      and copy the API Read Access Token, the long one. TMDB hears which titles Alfred looks up, and
      nothing else about you.
    </KeySettings>
  );
}

/** Delays, gates and bag belts on a trip's day, and the notifications when they change. */
export function FlightStatusSettings() {
  return (
    <KeySettings
      title="Flight status"
      service="FlightAware"
      summary="Delays, gates and bag belts"
      path="/api/flight-status"
      queryKey={queryKeys.flightStatus}
    >
      Delays, gates and bag belts for flights on your trips, and a notification when the departure
      time or gate changes. It needs a key of your own: make a Personal account at{" "}
      <Link href="https://www.flightaware.com/commercial/aeroapi/">FlightAware AeroAPI</Link>.
      FlightAware charges for each look past a free monthly amount. Alfred looks about 70 times for
      each flight, from a day before it leaves, and every five minutes at most while the page for
      the day is open.
    </KeySettings>
  );
}
