import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { openSettings } from "@/features/settings/route";
import { api } from "@/lib/api";

/** Shown with whatever comes as a notification, as long as no device would get one. */
export function NoDevices({ so }: { so: string }) {
  const { data } = useQuery({
    queryKey: ["push"],
    queryFn: () => api<{ devices: number }>("/api/push"),
  });
  if (data?.devices !== 0) return null;
  return (
    <p className="text-muted-foreground mt-4 text-sm">
      No device gets notifications yet, so {so}.{" "}
      <Button variant="link" className="h-auto p-0" onClick={() => openSettings("notifications")}>
        Turn them on
      </Button>
    </p>
  );
}
