import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { CopyField } from "./CopyField";
import { Fold, shortDate } from "./parts";

const voiceKey = ["voice-key"] as const;

/**
 * The key Home Assistant's Alfred integration signs in with, so its voice assistant can talk
 * to Alfred. The key is shown once, when it's made.
 */
export function VoiceSettings() {
  const client = useQueryClient();
  const stored = useQuery({
    queryKey: voiceKey,
    queryFn: () => api<{ createdAt: string | null }>("/api/voice-key"),
  });
  const [fresh, setFresh] = useState<string | null>(null);
  const make = useMutation({
    mutationFn: () => api<{ key: string; createdAt: string }>("/api/voice-key", { method: "POST" }),
    onSuccess: ({ key, createdAt }) => {
      setFresh(key);
      client.setQueryData(voiceKey, { createdAt });
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: () => api("/api/voice-key", { method: "DELETE" }),
    onSuccess: () => {
      setFresh(null);
      client.setQueryData(voiceKey, { createdAt: null });
      toast.success(
        "Voice key removed. Home Assistant can't reach Alfred until you make a new one.",
      );
    },
    onError: (error) => toast.error(error.message),
  });
  const createdAt = stored.data?.createdAt;

  return (
    <Fold
      title="Voice assistant"
      status={createdAt ? "Has a key" : "Talk to Alfred through Home Assistant"}
      isOn={Boolean(createdAt)}
    >
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        Talk to Alfred through Home Assistant's voice assistant. Add the Alfred integration in Home
        Assistant, then give it this address and a key. Locks, the alarm, garage doors and sending
        mail are asked out loud, and a plain yes does it, so anyone who can talk to your voice
        assistant can say yes.
      </p>
      <div className="mt-3 max-w-prose space-y-3">
        <CopyField label="Alfred's address" value={window.location.origin} />
        {fresh && (
          <div>
            <CopyField label="Voice key" value={fresh} />
            <p className="text-muted-foreground mt-1 text-sm">
              Copy it now; Alfred won't show it again.
            </p>
          </div>
        )}
        {createdAt && !fresh && (
          <p className="text-muted-foreground text-sm">A key made on {shortDate(createdAt)}.</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => make.mutate()} disabled={make.isPending}>
            {createdAt ? "Make a new key" : "Make a key"}
          </Button>
          {createdAt && (
            <Button variant="ghost" onClick={() => remove.mutate()} disabled={remove.isPending}>
              Remove the key
            </Button>
          )}
        </div>
        {createdAt && (
          <p className="text-muted-foreground text-sm">
            A new key replaces the old one, so Home Assistant needs the new one too.
          </p>
        )}
      </div>
    </Fold>
  );
}
