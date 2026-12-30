import type { ProtectedRoutes } from "./app";
import { sessionRoutes } from "./auth/session-routes";
import { billRoutes } from "./bills/routes";
import { briefRoutes } from "./brief/routes";
import { chatRoutes } from "./chat/route";
import { checkupRoutes } from "./checkup/routes";
import { feedbackRoutes } from "./feedback/routes";
import { misreadRoutes } from "./google/gmail/misread-routes";
import { googlePreviewRoutes } from "./google/preview-routes";
import { googleRoutes } from "./google/routes";
import { homeRoutes } from "./home/routes";
import { iCloudRoutes } from "./icloud/routes";
import { manualRoutes } from "./manuals/routes";
import { mcpRoutes } from "./mcp/routes";
import { memoryRoutes } from "./memory/routes";
import { modelRoutes } from "./models/routes";
import { moneyRoutes } from "./money/routes";
import { notificationRoutes } from "./notifications/routes";
import { packageRoutes } from "./packages/routes";
import { proxmoxRoutes } from "./proxmox/routes";
import { pushRoutes } from "./push/routes";
import { reminderRoutes } from "./reminders/routes";
import { replyRoutes } from "./replies/routes";
import { returnRoutes } from "./returns/routes";
import { scheduleRoutes } from "./schedules/routes";
import { showRoutes } from "./shows/routes";
import { spendingRoutes } from "./spending/routes";
import { systemRoutes } from "./system/routes";
import { taxRoutes } from "./tax/routes";
import { threadRoutes } from "./threads/routes";
import { tripRoutes } from "./trips/routes";
import { uploadRoutes } from "./uploads/routes";
import { voiceKeyRoutes } from "./voice/routes";
import { webRoutes } from "./web/routes";

/** Every protected route group, in registration order. */
export const ROUTES: ProtectedRoutes[] = [
  modelRoutes,
  chatRoutes,
  threadRoutes,
  memoryRoutes,
  feedbackRoutes,
  uploadRoutes,
  webRoutes,
  googleRoutes,
  googlePreviewRoutes,
  misreadRoutes,
  iCloudRoutes,
  returnRoutes,
  taxRoutes,
  replyRoutes,
  briefRoutes,
  moneyRoutes,
  checkupRoutes,
  homeRoutes,
  proxmoxRoutes,
  packageRoutes,
  billRoutes,
  spendingRoutes,
  manualRoutes,
  showRoutes,
  mcpRoutes,
  sessionRoutes,
  pushRoutes,
  notificationRoutes,
  scheduleRoutes,
  reminderRoutes,
  tripRoutes,
  systemRoutes,
  voiceKeyRoutes,
];
