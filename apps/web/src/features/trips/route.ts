import { type MouseEvent, useEffect, useState } from "react";
import { openChatPath } from "@/features/chats/address";
import { openSettings, settingsSectionOf } from "@/features/settings/route";

/** The pages with the owner's day, week of money and films and series cover the chat as the trips do, and share their route. */
export type TripsRoute = {
  id?: string;
  today?: boolean;
  brief?: boolean;
  money?: boolean;
  shows?: boolean;
};

/** What an address opens: "/today" for the day, "/money" for the week's money, "/shows" for films and series, "/trips" for all the trips, "/trips/<id>" for one, or its day. */
export function tripsRouteOf(pathname: string): TripsRoute | null {
  if (/^\/today\/?$/.test(pathname)) return { brief: true };
  if (/^\/money\/?$/.test(pathname)) return { money: true };
  if (/^\/shows\/?$/.test(pathname)) return { shows: true };
  const match = /^\/trips(?:\/([\w-]+)(\/today)?)?\/?$/.exec(pathname);
  return match ? { id: match[1], ...(match[2] ? { today: true } : {}) } : null;
}

/** The trips page that's open, following the address bar and the back button. */
export function useTripsRoute(): TripsRoute | null {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  return tripsRouteOf(path);
}

function go(path: string) {
  const { pathname, search } = window.location;
  if (pathname + search !== path) window.history.pushState(null, "", path);
  // Settings and the pages both listen for this, so whichever is no longer open goes away.
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export const openTrips = (id?: string) => go(id ? `/trips/${id}` : "/trips");
export const openBrief = () => go("/today");
export const openMoney = () => go("/money");
export const openShows = () => go("/shows");
export const openTripDay = (id: string) => go(`/trips/${id}/today`);

/** Goes back to the chat that's open behind Settings, the trips or another page. */
export const showChat = () => go(openChatPath());

/** For a link to one of Alfred's own pages: opens it without loading the app again. */
export function openInPlace(event: MouseEvent<HTMLAnchorElement>) {
  // With a key held, the browser opens it in a new tab or window.
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  const { pathname, search } = event.currentTarget;
  const settings = settingsSectionOf(pathname);
  if (settings) openSettings(settings);
  // "?day=" says which day of a trip.
  else go(pathname + search);
}
