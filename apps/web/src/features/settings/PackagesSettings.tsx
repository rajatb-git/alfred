import type { PackageRecord, PackagesState } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderIcon, XIcon } from "lucide-react";
import { useId } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { usePackages } from "@/features/connections/queries";
import { PackageList } from "@/features/tools/packages/PackageList";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { browserTimezone } from "@/stores/chat-settings";
import { PageHeading, Section, timeAgo } from "./parts";

export function PackagesSettings() {
  const client = useQueryClient();
  const state = usePackages();
  const switchId = useId();
  const keep = (data: PackagesState) => client.setQueryData(queryKeys.packages, data);
  const onError = (error: Error) => toast.error(error.message);
  const check = useMutation({
    mutationFn: () => api<PackagesState>("/api/packages/check", { method: "POST" }),
    onSuccess: keep,
    onError,
  });
  const turn = useMutation({
    mutationFn: (enabled: boolean) =>
      api<PackagesState>(
        "/api/packages",
        jsonBody({ enabled, timezone: browserTimezone() }, "PUT"),
      ),
    onSuccess: (data) => {
      keep(data);
      // Joins the first look, which has already started, so its results show when it's done.
      if (data.enabled) check.mutate();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (item: PackageRecord) => api(`/api/packages/${item.id}`, { method: "DELETE" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.packages }),
    onError,
  });
  const data = state.data;

  return (
    <div>
      <PageHeading
        title="Packages"
        more={
          <p>
            Alfred looks every half hour, and notifies you when something is delivered. Ask in a
            chat what's arriving today.
          </p>
        }
      >
        What's on its way to you, from your shipping emails.
      </PageHeading>
      <label htmlFor={switchId} className="mt-5 flex items-center gap-2.5 text-sm">
        <Switch
          id={switchId}
          checked={data?.enabled ?? false}
          disabled={!data || turn.isPending}
          onCheckedChange={(on) => turn.mutate(on)}
        />
        Track packages from my email
      </label>
      {state.isError && (
        <p className="text-rose mt-4 text-sm">Couldn't load packages: {state.error.message}</p>
      )}
      {data?.enabled && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            {check.isPending && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
            {check.isPending ? "Reading shipping emails" : "Look now"}
          </Button>
          {data.checkedAt && !check.isPending && (
            <p className="text-muted-foreground text-sm">Last looked {timeAgo(data.checkedAt)}</p>
          )}
        </div>
      )}
      {data?.enabled && data.error && !check.isPending && (
        <p className="text-rose mt-3 text-sm">The last look didn't work: {data.error}</p>
      )}
      {data && (data.enabled || data.packages.length > 0) && (
        <Section title="On their way, and delivered this week">
          {data.packages.length ? (
            <PackageList
              packages={data.packages}
              action={(item) => (
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 pointer-coarse:size-10 shrink-0"
                  aria-label={`Remove the package from ${item.sender}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(item)}
                >
                  <XIcon />
                </Button>
              )}
            />
          ) : (
            <p className="text-muted-foreground mt-1 text-sm">
              {check.isPending
                ? "The first look reads two weeks of emails, so it can take a few minutes."
                : "Nothing on its way."}
            </p>
          )}
        </Section>
      )}
    </div>
  );
}
