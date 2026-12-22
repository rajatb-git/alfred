import { useEffect, useState } from "react";
import { openChatPath } from "@/features/chats/address";

const CHANGED = "alfred:trips-route";

/** What a trips address opens: "/trips" for them all, "/trips/<id>" for one. */
export function tripsRouteOf(pathname: string): { id?: string } | null {
  const match = /^\/trips(?:\/([\w-]+))?\/?$/.exec(pathname);
  return match ? { id: match[1] } : null;
}

/** The trips page that's open, following the address bar and the back button. */
export function useTripsRoute(): { id?: string } | null {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener("popstate", update);
    window.addEventListener(CHANGED, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(CHANGED, update);
    };
  }, []);
  return tripsRouteOf(path);
}

function go(path: string) {
  if (window.location.pathname !== path) window.history.pushState(null, "", path);
  window.dispatchEvent(new Event(CHANGED));
}

export const openTrips = (id?: string) => go(id ? `/trips/${id}` : "/trips");

/** Goes back to the chat that's open behind the trips. */
export function closeTrips() {
  if (tripsRouteOf(window.location.pathname)) go(openChatPath());
}
