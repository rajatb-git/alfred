import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { Field, FormButtons, Section } from "./parts";

type State = { connected: boolean };

/** The owner's own FlightAware key, for delays, gates and bag belts on a trip's day. */
export function FlightStatusSettings() {
  const client = useQueryClient();
  const state = useQuery({
    queryKey: queryKeys.flightStatus,
    queryFn: () => api<State>("/api/flight-status"),
  });
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);
  const [key, setKey] = useState("");
  const keep = (data: State) => {
    client.setQueryData(queryKeys.flightStatus, data);
    void client.invalidateQueries({ queryKey: queryKeys.trips });
  };
  const save = useMutation({
    mutationFn: () => api<State>("/api/flight-status", jsonBody({ key }, "PUT")),
    onSuccess: (data) => {
      keep(data);
      setAdding(false);
      setKey("");
      toast.success("Flight status is on");
    },
  });
  const remove = useMutation({
    mutationFn: () => api<State>("/api/flight-status", { method: "DELETE" }),
    onSuccess: keep,
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Section title="Flight status">
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        Delays, gates and bag belts for flights on your trips, from FlightAware. It needs a key of
        your own: make a Personal account at{" "}
        <a
          href="https://www.flightaware.com/commercial/aeroapi/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-brass underline underline-offset-4"
        >
          FlightAware AeroAPI
        </a>
        . FlightAware charges for each look past a free monthly amount; Alfred looks at most every
        five minutes, and only while the page for the day is open or you ask.
      </p>
      {state.data?.connected ? (
        <div className="mt-3 flex items-center gap-3 text-sm">
          <p className="text-verdigris flex-1">A FlightAware key is saved.</p>
          <Button
            variant="outline"
            size="sm"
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
          <Field label="FlightAware key">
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
          Add a FlightAware key
        </Button>
      )}
    </Section>
  );
}
