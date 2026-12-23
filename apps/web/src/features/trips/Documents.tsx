import type { TripBooking, TripDocument, TripRecord } from "@alfred/shared";
import { LoaderIcon, PlusIcon, TicketIcon, XIcon } from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { gmailThreadUrl } from "@/features/tools/google/format";
import { uploadUrl } from "@/runtime/attachment-adapter";
import { useTripChange } from "./queries";

/** A pass over the whole screen, on white for the scanner, with the screen kept on. */
function Viewer({ document: shown, onClose }: { document: TripDocument; onClose: () => void }) {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let closed = false;
    void navigator.wakeLock
      ?.request("screen")
      .then((sentinel) => {
        lock = sentinel;
        if (closed) void sentinel.release();
      })
      // Only on https, and not when the battery is low. The pass shows all the same.
      .catch(() => undefined);
    return () => {
      closed = true;
      void lock?.release();
    };
  }, []);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="top-0 left-0 flex h-dvh w-dvw max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-white p-0 text-black sm:max-w-none"
      >
        <div className="flex items-start gap-3 p-4">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-xl font-medium">{shown.title}</DialogTitle>
            <DialogDescription className="text-base text-black/70">
              {shown.details ?? "Turn your screen brightness up for the scanner."}
            </DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-11 text-black hover:bg-black/10 hover:text-black"
            aria-label="Close"
            onClick={onClose}
          >
            <XIcon className="size-6" />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto">
          {shown.images.map((id, i) => (
            <img
              key={id}
              src={uploadUrl(id)}
              alt={shown.images.length > 1 ? `${shown.title}, page ${i + 1}` : shown.title}
              className="h-full w-full shrink-0 snap-center object-contain p-2"
            />
          ))}
        </div>
        {shown.images.length > 1 && (
          <p className="p-3 text-center text-sm text-black/70">
            {shown.images.length} pages. Swipe for the next.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A booking's passes and receipts, big enough to tap in a queue, and ways to add one. */
export function Documents({ trip, booking }: { trip: TripRecord; booking: TripBooking }) {
  const change = useTripChange();
  const [open, setOpen] = useState<TripDocument | null>(null);
  const kind = useRef<TripDocument["kind"]>("pass");
  const input = useRef<HTMLInputElement>(null);
  const path = `/${trip.id}/bookings/${booking.id}/documents`;
  const add = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // So the same file can be picked again after a mistake.
    e.target.value = "";
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    body.append("kind", kind.current);
    change.mutate({ path, init: { method: "POST", body } });
  };
  const pick = (what: TripDocument["kind"]) => {
    kind.current = what;
    input.current?.click();
  };
  const isFlight = booking.kind === "flight";
  return (
    <div>
      {booking.documents?.map((document) => (
        <div key={document.id} className="mb-2 flex items-center gap-1">
          {document.images.length ? (
            <button
              type="button"
              onClick={() => setOpen(document)}
              className="border-brass/50 bg-brass/10 hover:bg-brass/15 focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-4 rounded-xl border p-3 text-start outline-none focus-visible:ring-2"
            >
              <img
                src={uploadUrl(document.images[0]!)}
                alt=""
                className="size-14 shrink-0 rounded-md bg-white object-contain"
              />
              <span className="min-w-0">
                <span className="text-foreground block font-medium">{document.title}</span>
                <span className="text-muted-foreground block truncate text-sm">
                  {document.details ?? "Tap to show it"}
                </span>
              </span>
            </button>
          ) : (
            <a
              href={gmailThreadUrl(document.account ?? "", document.threadId ?? "")}
              target="_blank"
              rel="noopener noreferrer"
              className="border-border flex min-w-0 flex-1 items-center gap-4 rounded-xl border p-3"
            >
              <TicketIcon aria-hidden className="text-brass size-6 shrink-0" />
              <span>
                <span className="text-foreground block font-medium">{document.title}</span>
                <span className="text-muted-foreground block text-sm">Open the email</span>
              </span>
            </a>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-10 shrink-0"
            aria-label={`Remove ${document.title}`}
            onClick={() =>
              change.mutate({ path: `${path}/${document.id}`, init: { method: "DELETE" } })
            }
          >
            <XIcon />
          </Button>
        </div>
      ))}
      <input
        ref={input}
        type="file"
        aria-label={`Pass or receipt for ${booking.title}`}
        accept="image/*,.pdf,.pkpass,application/pdf,application/vnd.apple.pkpass"
        className="hidden"
        onChange={add}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={change.isPending}
          onClick={() => pick(isFlight ? "pass" : "other")}
        >
          {change.isPending ? (
            <LoaderIcon className="animate-spin motion-reduce:animate-none" />
          ) : (
            <PlusIcon />
          )}
          {isFlight ? "Boarding pass" : "Ticket"}
        </Button>
        {isFlight && (
          <Button variant="outline" disabled={change.isPending} onClick={() => pick("bag")}>
            <PlusIcon />
            Bag receipt
          </Button>
        )}
      </div>
      {open && <Viewer document={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
