// Alfred's service worker: shows the notifications Alfred sends, and opens the right page on a tap.
// Plain JavaScript, served as it is from the site's root so it can cover every page.

self.addEventListener("install", () => self.skipWaiting());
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
