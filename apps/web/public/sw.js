// Alfred's service worker: shows the notifications Alfred sends, opens the right page on a tap,
// and takes what other apps share to Alfred.
// Plain JavaScript, served as it is from the site's root so it can cover every page.

self.addEventListener("install", (event) => {
  self.skipWaiting();
  // Only a share needs this worker to see a request. Everything else goes straight to the
  // network, as if there were no worker, where the browser can do that.
  if (event.addRoutes) {
    event.waitUntil(
      event
        .addRoutes({
          condition: { not: { requestMethod: "post", urlPattern: "/share" } },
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
        badge: "/icon-192.png",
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
