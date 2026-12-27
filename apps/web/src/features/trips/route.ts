import { useEffect, useState } from "react";
import { openChatPath } from "@/features/chats/address";

const CHANGED = "alfred:trips-route";

/** The page with the owner's day covers the chat as the trips do, so it shares their route. */
export type TripsRoute = { id?: string; today?: boolean; brief?: boolean };

/** What an address opens: "/today" for the day, "/trips" for all the trips, "/trips/<id>" for one, or its day. */
export function tripsRouteOf(pathname: string): TripsRoute | null {
  if (/^\/today\/?$/.test(pathname)) return { brief: true };
  const match = /^\/trips(?:\/([\w-]+)(\/today)?)?\/?$/.exec(pathname);
  return match ? { id: match[1], ...(match[2] ? { today: true } : {}) } : null;
}

/** The trips page that's open, following the address bar and the back button. */
export function useTripsRoute(): TripsRoute | null {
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
export const openBrief = () => go("/today");
export const openTripDay = (id: string) => go(`/trips/${id}/today`);

/** Goes back to the chat that's open behind the trips. */
export function closeTrips() {
  if (tripsRouteOf(window.location.pathname)) go(openChatPath());
}
