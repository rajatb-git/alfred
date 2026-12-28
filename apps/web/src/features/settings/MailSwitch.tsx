import type { MailWatch } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderIcon } from "lucide-react";
import { useId } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api, jsonBody } from "@/lib/api";
import { browserTimezone } from "@/stores/chat-settings";
import { timeAgo } from "./parts";

/**
 * Switches on something Alfred looks for by himself, and shows when he last did. `path` answers
 * each change with the page's new state, which is kept under `queryKey`.
 */
export function MailSwitch({
  path,
  queryKey,
  watch,
  label,
  firstLook,
  busyLabel = "Reading emails",
}: {
  path: string;
  queryKey: readonly string[];
  watch: MailWatch | undefined;
  label: string;
  firstLook: string;
  busyLabel?: string;
}) {
  const client = useQueryClient();
  const id = useId();
  const onError = (error: Error) => toast.error(error.message);
  const check = useMutation({
    mutationFn: () => api<MailWatch>(`${path}/check`, { method: "POST" }),
    onSuccess: (data) => client.setQueryData(queryKey, data),
    onError,
  });
  const turn = useMutation({
    mutationFn: (enabled: boolean) =>
      api<MailWatch>(path, jsonBody({ enabled, timezone: browserTimezone() }, "PUT")),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      // Joins the first look, which has already started, so its results show when it's done.
      if (data.enabled) check.mutate();
    },
    onError,
  });
  return (
    <>
      <label htmlFor={id} className="mt-5 flex items-center gap-2.5 text-sm">
        <Switch
          id={id}
          checked={watch?.enabled ?? false}
          disabled={!watch || turn.isPending}
          onCheckedChange={(on) => turn.mutate(on)}
        />
        {label}
      </label>
      {watch?.enabled && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            {check.isPending && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
            {check.isPending ? busyLabel : "Look now"}
          </Button>
          {watch.checkedAt && !check.isPending && (
            <p className="text-muted-foreground text-sm">Last looked {timeAgo(watch.checkedAt)}</p>
          )}
          {!watch.checkedAt && (
            <p className="text-muted-foreground w-full text-sm">
              {firstLook} You can leave this page.
            </p>
          )}
        </div>
      )}
      {watch?.enabled && watch.error && !check.isPending && (
        <p className="text-rose mt-3 text-sm">The last look didn't work: {watch.error}</p>
      )}
    </>
  );
}
