import type { Brief } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, CircleAlertIcon } from "lucide-react";
import { useId } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { closeTrips } from "@/features/trips/route";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { browserTimezone } from "@/stores/chat-settings";

const link = "underline-offset-4 hover:underline";

/** Whether the brief comes as a notification, and when. */
function BriefTime({ settings }: Pick<Brief, "settings">) {
  const client = useQueryClient();
  const id = useId();
  const save = useMutation({
    mutationFn: (change: Partial<Brief["settings"]>) =>
      api<Brief["settings"]>(
        "/api/brief",
        jsonBody({ ...settings, ...change, timezone: browserTimezone() }, "PUT"),
      ),
    onSuccess: (saved) =>
      client.setQueryData<Brief>(
        queryKeys.brief,
        (brief) => brief && { ...brief, settings: saved },
      ),
    onError: (error) => toast.error(error.message),
  });
  return (
    <div className="border-border/70 mt-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-5 text-sm">
      <Switch
        id={id}
        checked={settings.enabled}
        disabled={save.isPending}
        onCheckedChange={(enabled) => save.mutate({ enabled })}
      />
      <label htmlFor={id}>Notify me of this every day at</label>
      <Input
        type="time"
        aria-label="Time of the brief"
        className="w-32"
        // Saved once it's whole, not while it's being typed.
        key={settings.time}
        defaultValue={settings.time}
        onBlur={({ target }) =>
          target.value && target.value !== settings.time && save.mutate({ time: target.value })
        }
      />
    </div>
  );
}

/** The owner's day on one page, in the place of the chat. */
export function BriefPage() {
  const { data, error } = useQuery({
    queryKey: queryKeys.brief,
    queryFn: () => api<Brief>(`/api/brief?${new URLSearchParams({ timezone: browserTimezone() })}`),
    staleTime: 60_000,
  });
  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-4 pt-4 pb-20 sm:px-8 md:pt-14">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground mb-4 -ms-2"
          onClick={closeTrips}
        >
          <ArrowLeftIcon />
          Back to the chat
        </Button>
        {error && <p className="text-rose text-sm">Couldn't load your day: {error.message}</p>}
        {!data && !error && (
          <p role="status" className="text-muted-foreground text-sm">
            Looking at your day
          </p>
        )}
        {data && (
          <article>
            <h1 className="font-display text-foreground text-4xl leading-tight font-medium">
              {new Date(`${data.day}T12:00:00`).toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </h1>
            <p className="text-foreground/90 mt-3 text-lg leading-relaxed">{data.opening}</p>
            {data.sections.map(({ title, lines }) => (
              <section key={title} className="mt-7">
                <h2 className="text-foreground text-sm font-semibold">{title}</h2>
                <ul className="mt-1.5 space-y-1.5">
                  {lines.map(({ text, url, isUrgent }) => (
                    <li
                      key={text}
                      className={cn(
                        "flex items-start gap-2 leading-relaxed",
                        isUrgent ? "text-rose" : "text-foreground/85",
                      )}
                    >
                      {isUrgent && <CircleAlertIcon aria-hidden className="mt-1 size-4 shrink-0" />}
                      {url ? (
                        <a
                          href={url}
                          className={link}
                          {...(url.startsWith("/")
                            ? {}
                            : { target: "_blank", rel: "noopener noreferrer" })}
                        >
                          {text}
                        </a>
                      ) : (
                        <span>{text}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {data.problems.map((problem) => (
              <p key={problem} className="text-muted-foreground mt-6 text-sm">
                {problem}
              </p>
            ))}
            <BriefTime settings={data.settings} />
          </article>
        )}
      </div>
    </div>
  );
}
