import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

const review = (id: string, objects: string[]) =>
  JSON.stringify({
    type: "new",
    after: { id, camera: "front_door", severity: "alert", data: { objects, zones: ["porch"] } },
  });

test("a person at the door is rewritten and sent, and a car is dropped", async ({ page }) => {
  await signIn(page);
  await page.request.put("/api/home", {
    headers: { "content-type": "application/json" },
    data: { url: "http://homeassistant.local:8123", token: "good-token" },
  });
  await page.goto("/settings/notifications");
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  // Headless Chromium reports notifications as blocked, so either state is fine here.
  await expect(
    page.getByText(
      /Get notifications on this device|Notifications are blocked|can't get notifications/,
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Set up the broker" }).click();
  await page.getByLabel("Broker address").fill("mqtt://127.0.0.1:1");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: /broker/ })).toHaveText(
    "Alfred couldn't reach the broker at 127.0.0.1:1. Check the address and port, and that the broker is running; Alfred tries again every 10 seconds.",
    { timeout: 25_000 },
  );

  await page.getByRole("button", { name: "Add Frigate" }).click();
  await page.getByLabel("Rules").fill("People at the door matter; cars don't.");
  await page.getByLabel("Also send through Home Assistant's app").click();
  await page.getByRole("button", { name: "Save source" }).click();
  await expect(page.getByText("People at the door matter; cars don't.")).toBeVisible();

  const log = page.getByRole("list", { name: "Notifications received" });
  await page.getByLabel("Message", { exact: true }).fill(review("e2e-1", ["person"]));
  await page.getByRole("button", { name: "Try it" }).click();
  await expect(log.getByText("Rewritten")).toBeVisible();
  await expect(
    log.getByText("Sent as: Someone at the door. A person is on the porch."),
  ).toBeVisible();
  await expect(log.getByText(/Went to Home Assistant\./)).toBeVisible();

  await page.getByLabel("Message", { exact: true }).fill(review("e2e-2", ["car"]));
  await page.getByRole("button", { name: "Try it" }).click();
  await expect(log.getByText("Dropped")).toBeVisible();
  await expect(log.getByText("Cars are ignored.")).toBeVisible();
});
