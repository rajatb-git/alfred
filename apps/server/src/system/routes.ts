import type { ProtectedRoutes } from "../app";
import { liveStatus, systemStatus } from "./status";

export const systemRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/system", async (c) => c.json(await systemStatus(s)));
  // The light half, for the debug panel's every-few-seconds look.
  app.get("/api/system/live", async (c) => c.json(await liveStatus(s)));
};
