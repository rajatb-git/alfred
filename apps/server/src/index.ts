import { serve } from "@hono/node-server";
import { createAgents } from "./agents";
import { createApp, VERSION } from "./app";
import { currentSetupCode } from "./auth/setup-code";
import { startBillChecks } from "./bills/check";
import { bootstrap } from "./bootstrap";
import { startBirthdays } from "./brief/birthdays";
import { startBrief } from "./brief/brief";
import { startLeaving } from "./brief/leave";
import { startLooking } from "./google/gmail/watch";
import { startHabits } from "./home/habits";
import { mcpManager } from "./mcp/manager";
import { startMoney } from "./money/week";
import { startListening } from "./notifications/listener";
import { startPackageChecks } from "./packages/check";
import { startPhoneUpdates } from "./phone/updates";
import { startReminders } from "./reminders/run";
import { lookForReplies } from "./replies/check";
import { lookForReturns } from "./returns/check";
import { ROUTES } from "./routes";
import { startScheduler } from "./schedules/run";
import { SETTING } from "./settings/store";
import { startShows } from "./shows/check";
import { startSpending } from "./spending/sync";
import { lookForTaxPapers } from "./tax/check";
import { startTrips } from "./trips/check";

const services = await bootstrap(createAgents);
const { config } = services;
if (config.fakeServices) {
  // Only for tests and demos: a pretend Google, Home Assistant, Proxmox and web, and with fakeModel,
  // answers from a script instead of Ollama.
  const [
    { setModelOverride },
    { scriptedModel, FAKE_MODEL_INFO, SPARE_MODEL_INFO },
    { defaultFakeScript },
    { setWebOverride },
    { fakeWeb },
    { installFakeGoogle },
    { installFakeHomeAssistant },
    { installFakeProxmox },
    { installFakePlaid },
    { installFakeICloud },
  ] = await Promise.all([
    import("./models/registry"),
    import("./testing/mock-model"),
    import("./testing/fake-script"),
    import("./web/override"),
    import("./testing/fake-web"),
    import("./testing/fake-google-world"),
    import("./testing/fake-home-assistant"),
    import("./testing/fake-proxmox"),
    import("./testing/fake-plaid"),
    import("./testing/fake-imap"),
  ]);
  if (config.fakeModel)
    setModelOverride(() => scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO, SPARE_MODEL_INFO]);
  setWebOverride(fakeWeb);
  installFakeGoogle(config);
  installFakeHomeAssistant();
  installFakeProxmox();
  installFakePlaid();
  installFakeICloud();
}
const app = await createApp(services, ROUTES);
const setupCode = await currentSetupCode(services);
// Notifications from the MQTT broker, when one is set up in Settings.
void startListening(services.db).catch((error) =>
  console.error("[alfred] couldn't start listening for notifications:", error),
);
// Prompts the owner set to run on a schedule, in Settings.
startScheduler(services);
// Reminders and upkeep, sent on time whatever the scheduled prompts are doing.
startReminders(services.db);
// Shipping emails, when package tracking is on in Settings.
startPackageChecks(services.db);
// Billing emails, when that's on in Settings.
startBillChecks(services.db);
// Last days to return things, tax forms, and emails nobody answered, when they're on in Settings.
startLooking(services.db, SETTING.returns, lookForReturns);
startLooking(services.db, SETTING.tax, lookForTaxPapers);
startLooking(services.db, SETTING.replies, lookForReplies);
// The day's page and its notification, when that's on.
startBrief(services.db);
// When to leave for what's in the calendar, and birthdays, when those are on.
startLeaving(services.db);
startBirthdays(services.db);
// What the owner does at home most days, when that's on.
startHabits(services.db);
// What the accounts are worth each day, and the week's money on Sundays.
startMoney(services.db);
// Card purchases from Plaid, when banks are connected in Settings.
startSpending(services.db);
// Booking emails for trips, travel coming up, and the weather there.
startTrips(services.db);
// New episodes and seasons of what the owner watches, once there's a TMDB key.
startShows(services.db);
// New versions of the phone app, while a phone is connected.
startPhoneUpdates(services.db);

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`[alfred] v${VERSION} listening on http://${info.address}:${info.port}`);
  console.log(`[alfred] public URL ${config.publicUrl}`);
  console.log(`[alfred] data folder ${config.dataDir}`);
  console.log(
    `[alfred] Ollama at ${config.ollamaUrl}${config.fakeModel ? " (fake model on)" : ""}`,
  );
  if (setupCode) {
    console.log(`[alfred] First-time setup: open Alfred and enter the setup code ${setupCode}`);
  }
});

const shutdown = (signal: string) => {
  console.log(`[alfred] ${signal} received, shutting down`);
  void mcpManager().closeAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
