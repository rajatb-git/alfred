import { useAui } from "@assistant-ui/react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useRunningChats } from "@/features/chats/running";
import { canTalk } from "@/features/talk/speech";
import { useUi } from "@/stores/ui";
import { focusComposerEnd } from "./ComposerPopovers";

/**
 * Acts on how Alfred was opened from the phone: "/?talk" (the Talk to Alfred shortcut) starts
 * talking hands-free, "/?new" (New chat) puts the cursor in the message box, and "/?share" (sharing from
 * another app) puts what was shared in the box. Each opens on a new chat; nothing is sent.
 */
export function useLaunchAction() {
  const aui = useAui();
  // Waits, like a saved draft does, for the running chats, so the draft goes back in first.
  const runningKnown = useRunningChats().isFetched;
  const done = useRef(false);

  useEffect(() => {
    if (!runningKnown || done.current) return;
    const params = new URLSearchParams(window.location.search);
    const action = ["talk", "new", "share"].find((name) => params.has(name));
    if (!action) return;
    done.current = true;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    focusComposerEnd();
    // In a browser that can't listen, the cursor in the box will do.
    if (action === "talk" && canTalk()) useUi.getState().setTalking(true);
    if (action === "share") void addShared(aui);
  }, [aui, runningKnown]);
}

/** Puts what the service worker kept from a share into the message box, then forgets it. */
async function addShared(aui: ReturnType<typeof useAui>) {
  const cache = await caches.open("alfred-share");
  for (const request of await cache.keys()) {
    const response = await cache.match(request);
    if (!response) continue;
    if (new URL(request.url).pathname === "/share/text") {
      const text = await response.text();
      const typed = aui.composer().getState().text;
      if (text) aui.composer().setText(typed ? `${typed}\n\n${text}` : text);
      continue;
    }
    const name = decodeURIComponent(response.headers.get("x-name") ?? "") || "Shared file";
    const file = new File([await response.blob()], name, {
      type: response.headers.get("content-type") ?? "",
    });
    await aui
      .composer()
      .addAttachment(file)
      .catch((error: unknown) => {
        toast.error(`Couldn't attach ${name}`, {
          description: error instanceof Error ? error.message : undefined,
        });
      });
  }
  await caches.delete("alfred-share");
  focusComposerEnd();
}
