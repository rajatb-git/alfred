// Alfred's service worker: shows the notifications Alfred sends, opens the right page on a tap,
// and takes what other apps share to Alfred.
// Plain JavaScript, served as it is from the site's root so it can cover every page.

// What a trip's pages are made of. The network comes first; the copy is for when there's none.
const KEPT = [
  "/",
  "/trips*",
  "/trips/*",
  "/assets/*",
  "/api/trips*",
  "/api/trips/*",
  "/api/auth/status",
  "/api/uploads/*",
];
const TRIPS = "alfred-trips";

function isKept(request, url) {
  if (request.method !== "GET" || url.origin !== self.location.origin) return false;
  if (request.mode === "navigate") return /^\/(trips(\/.*)?)?$/.test(url.pathname);
  if (/^\/(assets\/|api\/trips|api\/auth\/status$)/.test(url.pathname)) return true;
  // Pictures only when a trip shows them, not every file in every chat.
  return (
    url.pathname.startsWith("/api/uploads/") &&
    Boolean(request.referrer) &&
    /^\/trips(\/|$)/.test(new URL(request.referrer).pathname)
  );
}

async function networkFirst(request, url) {
  const cache = await caches.open(TRIPS);
  // Every address of the app is the same page.
  const key = request.mode === "navigate" ? "/trips" : url.pathname + url.search;
  try {
    const response = await fetch(request);
    if (response.status === 401) await caches.delete(TRIPS);
    else if (response.ok) {
      if (key === "/trips") {
        // A new version has new scripts, so the old ones can go.
        const page = await response.clone().text();
        const before = await cache.match(key);
        if (before && (await before.text()) !== page) {
          for (const old of await cache.keys()) {
            if (new URL(old.url).pathname.startsWith("/assets/")) await cache.delete(old);
          }
        }
      }
      await cache.put(key, response.clone());
    }
    return response;
  } catch (error) {
    const copy = await cache.match(key);
    if (!copy) throw error;
    // Without signal the trips are all that works, so the app opens there.
    return key === "/trips" && url.pathname === "/" ? Response.redirect("/trips") : copy;
  }
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  // Only a share, and what a trip needs without signal, go through this worker. Everything else
  // goes straight to the network, as if there were no worker, where the browser can do that.
  if (event.addRoutes) {
    event.waitUntil(
      event
        .addRoutes({
          condition: {
            not: {
              or: [
                { requestMethod: "post", urlPattern: "/share" },
                ...KEPT.map((urlPattern) => ({ requestMethod: "get", urlPattern })),
              ],
            },
          },
          source: "network",
        })
        .catch(() => undefined),
    );
  }
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// A picture, such as a camera snapshot, needs the owner signed in, so it's fetched here with the
// page's sign-in and handed to the notification as a data: address. Without it, words only.
async function pictureOf(address) {
  if (!address) return undefined;
  try {
    const response = await fetch(address, { credentials: "same-origin" });
    if (!response.ok) return undefined;
    const bytes = new Uint8Array(await response.arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return `data:${response.headers.get("content-type") || "image/jpeg"};base64,${btoa(text)}`;
  } catch {
    return undefined;
  }
}

// Sharing to Alfred from another app posts here. What was shared is kept in a cache, and a new
// chat opens to pick it up (see launch.ts).
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (isKept(event.request, url)) {
    event.respondWith(networkFirst(event.request, url));
    return;
  }
  if (event.request.method !== "POST" || url.pathname !== "/share") return;
  event.respondWith(
    (async () => {
      const form = await event.request.formData();
      await caches.delete("alfred-share");
      const cache = await caches.open("alfred-share");
      // Apps often send the same link as both the text and the address, so each is kept once.
      const parts = [
        ...new Set(["title", "text", "url"].map((key) => form.get(key)).filter(Boolean)),
      ];
      await cache.put("/share/text", new Response(parts.join("\n\n")));
      const files = form.getAll("files").filter((file) => file instanceof File && file.size > 0);
      for (const [i, file] of files.entries()) {
        const headers = { "content-type": file.type, "x-name": encodeURIComponent(file.name) };
        await cache.put(`/share/file/${i}`, new Response(file, { headers }));
      }
      return Response.redirect("/?share", 303);
    })(),
  );
});

self.addEventListener("push", (event) => {
  let message = { title: "Alfred", body: "", url: "/" };
  try {
    message = { ...message, ...event.data.json() };
  } catch {
    if (event.data) message.body = event.data.text();
  }
  event.waitUntil(
    pictureOf(message.image).then((image) =>
      self.registration.showNotification(message.title, {
        body: message.body,
        icon: "/icon-192.png",
        // Android shows only its outline, in the status bar.
        badge: "/badge.png",
        image,
        tag: message.tag,
        data: { url: message.url },
      }),
    ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      // Another site, such as a news story, opens beside Alfred and not in its place.
      if (new URL(url).origin !== self.location.origin) return self.clients.openWindow(url);
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = open.find((client) => new URL(client.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        return tab.navigate(url);
      }
      return self.clients.openWindow(url);
    })(),
  );
});
