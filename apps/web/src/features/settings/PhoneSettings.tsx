import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SmartphoneIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { CopyField } from "./CopyField";
import { Fold, shortDate } from "./parts";

const phoneKey = ["phone-key"] as const;
const APK = "https://github.com/rajatb-git/alfred/releases/latest/download/alfred.apk";

/** Connects the Android app, which makes Alfred the phone's assistant. */
export function PhoneSettings() {
  const client = useQueryClient();
  const stored = useQuery({
    queryKey: phoneKey,
    queryFn: () => api<{ createdAt: string | null }>("/api/phone-key"),
  });
  const [fresh, setFresh] = useState<string | null>(null);
  const make = useMutation({
    mutationFn: () => api<{ key: string; createdAt: string }>("/api/phone-key", { method: "POST" }),
    onSuccess: ({ key, createdAt }) => {
      setFresh(key);
      client.setQueryData(phoneKey, { createdAt });
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: () => api("/api/phone-key", { method: "DELETE" }),
    onSuccess: () => {
      setFresh(null);
      client.setQueryData(phoneKey, { createdAt: null });
      toast.success("The phone can't reach Alfred until you connect it again.");
    },
    onError: (error) => toast.error(error.message),
  });
  const createdAt = stored.data?.createdAt;
  const query = fresh && new URLSearchParams({ address: window.location.origin, key: fresh });

  return (
    <Fold
      title="Alfred on your phone"
      status={createdAt ? "A phone is connected" : "Make him your Android phone's assistant"}
      isOn={Boolean(createdAt)}
    >
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        The Android app puts Alfred where Gemini is now: on the power button, and on “Hey Alfred”.
        Install it, then open this page on that phone and connect it.
      </p>
      <div className="mt-3 max-w-prose space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <a href={APK}>Get the app</a>
          </Button>
          {!fresh && (
            <Button variant="outline" onClick={() => make.mutate()} disabled={make.isPending}>
              {createdAt ? "Connect another phone" : "Connect this phone"}
            </Button>
          )}
          {createdAt && (
            <Button variant="ghost" onClick={() => remove.mutate()} disabled={remove.isPending}>
              Disconnect the phone
            </Button>
          )}
        </div>
        {query && (
          <div className="space-y-3">
            <Button asChild>
              {/* Only Alfred's own app can open this, so no other app sees the key. */}
              <a
                href={`intent://connect?${query}#Intent;scheme=alfred;package=home.alfred.assistant;end`}
              >
                <SmartphoneIcon />
                Finish in the app
              </a>
            </Button>
            <CopyField label="Or paste this in the app" value={`alfred://connect?${query}`} />
            <p className="text-muted-foreground text-sm">
              Alfred won't show this again. Whoever has it can talk to him as you.
            </p>
          </div>
        )}
        {createdAt && !fresh && (
          <p className="text-muted-foreground text-sm">
            Connected on {shortDate(createdAt)}. Connecting another one disconnects this one.
          </p>
        )}
      </div>
    </Fold>
  );
}
