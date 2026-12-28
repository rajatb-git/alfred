import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SmartphoneIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { CopyField } from "./CopyField";
import { Fold, shortDate } from "./parts";

const phoneKey = ["phone-key"] as const;
type PhoneKey = {
  createdAt: string | null;
  usedAt: string | null;
  /** The version of the app that's ready, when the phone has an older one. */
  newVersion: string | null;
};
const APK = "https://github.com/rajatb-git/alfred/releases/latest/download/alfred.apk";

const isAndroid = /Android/i.test(navigator.userAgent);
/** An address on the home network, which the phone can't reach from elsewhere. */
const isOnlyAtHome =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|lan|home)$|^[^.]+$/.test(
    window.location.hostname,
  );

/** Connects the Android app, which makes Alfred the phone's assistant. */
export function PhoneSettings() {
  const client = useQueryClient();
  const stored = useQuery({
    queryKey: phoneKey,
    queryFn: () => api<PhoneKey>("/api/phone-key"),
    // So the page says so when the phone gets through.
    refetchInterval: ({ state }) => (state.data?.createdAt && !state.data.usedAt ? 3000 : false),
  });
  const [fresh, setFresh] = useState<string | null>(null);
  const make = useMutation({
    mutationFn: () => api<{ key: string; createdAt: string }>("/api/phone-key", { method: "POST" }),
    onSuccess: ({ key, createdAt }) => {
      setFresh(key);
      client.setQueryData(phoneKey, { createdAt, usedAt: null, newVersion: null });
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: () => api("/api/phone-key", { method: "DELETE" }),
    onSuccess: () => {
      setFresh(null);
      client.setQueryData(phoneKey, { createdAt: null, usedAt: null, newVersion: null });
      toast.success("The phone can't reach Alfred until you connect it again.");
    },
    onError: (error) => toast.error(error.message),
  });
  const createdAt = stored.data?.createdAt;
  const usedAt = stored.data?.usedAt;
  const newVersion = stored.data?.newVersion;
  // Once the phone has got through, the link has done its work.
  const query =
    fresh && !usedAt && new URLSearchParams({ address: window.location.origin, key: fresh });

  return (
    <Fold
      title="Alfred on your phone"
      status={
        newVersion
          ? `Version ${newVersion} of the app is ready`
          : usedAt
            ? "A phone is connected"
            : createdAt
              ? "Waiting for the phone to connect"
              : "Make him your Android phone's assistant"
      }
      isOn={Boolean(usedAt)}
    >
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        The Android app puts Alfred where Gemini is now: on the power button, and on “Hey Alfred”.
        Install it, about 125 MB, then open this page on that phone and connect it.
      </p>
      <div className="mt-3 max-w-prose space-y-3">
        {newVersion && (
          <p className="text-foreground text-sm">
            Version {newVersion} is ready. On your phone, press Get the app and open the file. It
            keeps everything. If Android won't install it, you have a trial copy: remove that first,
            then connect the phone again.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant={newVersion ? "default" : "outline"} asChild>
            <a href={APK}>Get the app</a>
          </Button>
          {!query && (
            <Button
              variant="outline"
              onClick={() => {
                const ends =
                  "The phone that's connected now stops working until you connect it again.";
                if (!usedAt || window.confirm(`${ends} Go on?`)) make.mutate();
              }}
              disabled={make.isPending}
            >
              Connect a phone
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
            {isAndroid && (
              <Button asChild>
                {/* Only Alfred's own app can open this, so no other app sees the key. */}
                <a
                  href={`intent://connect?${query}#Intent;scheme=alfred;package=home.alfred.assistant;end`}
                >
                  <SmartphoneIcon />
                  Finish in the app
                </a>
              </Button>
            )}
            <div>
              <p className="text-foreground text-sm">
                {isAndroid
                  ? "If that opens nothing, install the app first, or copy this and paste it there:"
                  : "Copy this to your phone, and paste it in the app:"}
              </p>
              <CopyField label="Link for the app" value={`alfred://connect?${query}`} />
            </div>
            {isOnlyAtHome && (
              <p className="text-rose text-sm">
                {window.location.hostname} may only work at home. To use Alfred when you're out,
                open him at the address you use there, and connect the phone from that.
              </p>
            )}
            <p className="text-muted-foreground text-sm">
              Alfred won't show this again. Whoever has it can talk to him as you.
            </p>
          </div>
        )}
        {createdAt && !query && (
          <p className="text-muted-foreground text-sm">
            {usedAt
              ? `Connected on ${shortDate(usedAt)}. Connect a phone again if Alfred's address changes. A new link ends the one before.`
              : "The last link hasn't been used yet. If it's lost, connect a phone again for a new one."}
          </p>
        )}
      </div>
    </Fold>
  );
}
