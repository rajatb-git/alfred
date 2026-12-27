import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

// The fake server answers any Proxmox address with a pretend server, "pve". A secret of
// "wrong-secret" is refused, and one container is named like this computer, as Alfred's would be.

test("connects Proxmox, shows the server, and asks before turning a machine off", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/settings/connections");
  await page.getByRole("button", { name: /^Proxmox/ }).click();
  await page.getByRole("button", { name: "Connect Proxmox" }).click();
  await page.getByLabel("Proxmox address").fill("192.168.1.10");
  await page.getByLabel("Token ID").fill("alfred@pve!alfred");
  await page.getByLabel("Token secret").fill("wrong-secret");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  // Nothing is saved, and what was typed stays to be put right.
  await expect(page.getByRole("alert")).toContainText("Proxmox turned the token down");
  await expect(page.getByLabel("Token ID")).toHaveValue("alfred@pve!alfred");
  await page.getByLabel("Token secret").fill("good-secret");
  await page.getByRole("button", { name: "Connect", exact: true }).click();

  const row = page.getByRole("region", { name: "Proxmox", exact: true }).last();
  await expect(row.getByText("192.168.1.10:8006")).toBeVisible();
  await expect(row.getByText("Connected to Proxmox 9.1.2, 6 machines")).toBeVisible();
  await expect(row.getByRole("button", { name: "Options for Proxmox" })).toBeFocused();

  await page.goto("/");
  await send(page, "Is anything down?");
  const server = page.getByRole("region", { name: "Your server right now" });
  await expect(server.getByText(/The last backup run, on .*, failed: job errors\./)).toBeVisible();
  await expect(server.getByText(/Up 3 days, CPU 12%, memory 25%, backed up/)).toBeVisible();
  await expect(server.getByText("850 of 1000 GB, 85% full").first()).toBeVisible();

  await send(page, "Back up the frigate container");
  await expect(page.getByText("Backed up frigate to backups", { exact: true })).toBeVisible();

  await send(page, "Restart the frigate container");
  const reboot = page.getByRole("region", { name: "Reboot frigate" });
  await expect(reboot.getByText("Proxmox, machine 101")).toBeVisible();
  await reboot.getByRole("button", { name: "Reboot", exact: true }).click();
  await expect(reboot.getByText("Rebooted frigate")).toBeVisible();

  await send(page, "Restart yourself");
  const own = page.getByRole("region", { name: /^Reboot / }).last();
  await expect(own.getByText(/it will go quiet until it's back/)).toBeVisible();
  await own.getByRole("button", { name: "Leave it" }).click();
  await expect(own.getByText("Left as it was")).toBeVisible();
});
