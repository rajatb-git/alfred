import type { ProtectedRoutes } from "./app";
import { sessionRoutes } from "./auth/session-routes";
import { chatRoutes } from "./chat/route";
import { feedbackRoutes } from "./feedback/routes";
import { googlePreviewRoutes } from "./google/preview-routes";
import { googleRoutes } from "./google/routes";
import { homeRoutes } from "./home/routes";
import { manualRoutes } from "./manuals/routes";
import { mcpRoutes } from "./mcp/routes";
import { memoryRoutes } from "./memory/routes";
import { modelRoutes } from "./models/routes";
import { notificationRoutes } from "./notifications/routes";
import { packageRoutes } from "./packages/routes";
import { paperlessRoutes } from "./paperless/routes";
import { proxmoxRoutes } from "./proxmox/routes";
import { pushRoutes } from "./push/routes";
import { scheduleRoutes } from "./schedules/routes";
import { systemRoutes } from "./system/routes";
import { threadRoutes } from "./threads/routes";
import { uploadRoutes } from "./uploads/routes";
import { voiceKeyRoutes } from "./voice/routes";
import { webRoutes } from "./web/routes";

/** Every protected route group, in registration order. Tasks add their groups here. */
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
  homeRoutes,
  proxmoxRoutes,
  packageRoutes,
  paperlessRoutes,
  manualRoutes,
  mcpRoutes,
  sessionRoutes,
  pushRoutes,
  notificationRoutes,
  scheduleRoutes,
  systemRoutes,
  voiceKeyRoutes,
];
