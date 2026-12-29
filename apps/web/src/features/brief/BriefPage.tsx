import type { Brief } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, CircleAlertIcon, WalletIcon } from "lucide-react";
import { useId, useRef } from "react";
import { toast } from "sonner";
import { AlfredMark } from "@/components/alfred/AlfredMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { NoDevices } from "@/features/notifications/NoDevices";
import { openInPlace, openMoney, showChat } from "@/features/trips/route";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { browserTimezone } from "@/stores/chat-settings";

const link = "underline-offset-4 hover:underline";

/** Whether the brief comes as a notification, and when. */
function BriefTime({ settings }: Pick<Brief, "settings">) {
  const client = useQueryClient();
  const id = useId();
  const time = useRef<HTMLInputElement>(null);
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
        // With the time as it stands in the box: leaving that for the switch saves it only now.
        onCheckedChange={(enabled) =>
          save.mutate({ enabled, time: time.current?.value || settings.time })
        }
      />
      <label htmlFor={id}>Notify me of this every day at</label>
      <Input
        ref={time}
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

/** Notifications that come by themselves through the day. */
function Notices({ notices }: Pick<Brief, "notices">) {
  const client = useQueryClient();
  const id = useId();
  const turn = useMutation({
    mutationFn: ({ name, enabled }: { name: keyof Brief["notices"]; enabled: boolean }) =>
      api<Brief["notices"]>(
        `/api/brief/notices/${name}`,
        jsonBody({ enabled, timezone: browserTimezone() }, "PUT"),
      ),
    onSuccess: (saved) =>
      client.setQueryData<Brief>(queryKeys.brief, (brief) => brief && { ...brief, notices: saved }),
  });
  const rows = [
    { name: "leave", label: "Tell me when to leave for events with an address, by the traffic" },
    { name: "birthdays", label: "Tell me of birthdays in my contacts a week ahead" },
  ] as const;
  return (
    <div className="mt-4 space-y-4 text-sm">
      {rows.map(({ name, label }) => (
        <div key={name}>
          <div className="flex items-center gap-3">
            <Switch
              id={`${id}-${name}`}
              checked={notices[name].enabled}
              onCheckedChange={(enabled) => turn.mutate({ name, enabled })}
            />
            <label htmlFor={`${id}-${name}`}>{label}</label>
          </div>
          {turn.isError && turn.variables.name === name && (
            <p role="alert" className="text-rose mt-1.5">
              {turn.error.message}
            </p>
          )}
          {notices[name].error && (
            <p className="text-rose mt-1.5">The last look didn't work: {notices[name].error}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function Linked({ text, url }: { text: string; url?: string }) {
  if (!url) return <span>{text}</span>;
  const isOurs = url.startsWith("/");
  return (
    <a
      href={url}
      className={link}
      {...(isOurs ? { onClick: openInPlace } : { target: "_blank", rel: "noopener noreferrer" })}
    >
      {text}
    </a>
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
          onClick={showChat}
        >
          <ArrowLeftIcon />
          Back to the chat
        </Button>
        {error && <p className="text-rose text-sm">Couldn't load your day: {error.message}</p>}
        {!data && !error && (
          <p role="status" className="text-muted-foreground flex items-center gap-3 text-sm">
            <AlfredMark size={24} isWorking />
            Looking at your day
          </p>
        )}
        {data && (
          <article className="cascade">
            <h1 className="font-display text-foreground text-4xl leading-tight font-medium">
              {new Date(`${data.day}T12:00:00`).toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </h1>
            <p className="text-foreground/90 mt-3 text-lg leading-relaxed">
              <Linked
                text={data.opening}
                url={
                  data.sections
                    .flatMap(({ lines }) => lines)
                    .find(({ text }) => text === data.opening)?.url
                }
              />
            </p>
            {data.sections
              .flatMap(({ title, lines: all }) => {
                // The first sentence is often one of them.
                const lines = all.filter(({ text }) => text !== data.opening);
                return lines.length ? [{ title, lines }] : [];
              })
              .map(({ title, lines }) => (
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
                        {isUrgent && (
                          <CircleAlertIcon aria-hidden className="mt-1 size-4 shrink-0" />
                        )}
                        <Linked text={text} url={url} />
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
            <Button variant="outline" size="sm" className="mt-8" onClick={openMoney}>
              <WalletIcon />
              Your week in money
            </Button>
            <BriefTime settings={data.settings} />
            <Notices notices={data.notices} />
            {(data.settings.enabled ||
              data.notices.leave.enabled ||
              data.notices.birthdays.enabled) && <NoDevices so="these reach nobody" />}
          </article>
        )}
      </div>
    </div>
  );
}
