import type { ProtectedRoutes } from "./app";
import { chatRoutes } from "./chat/route";
import { modelRoutes } from "./models/routes";

/** Every protected route group, in registration order. Tasks add their groups here. */
export const ROUTES: ProtectedRoutes[] = [modelRoutes, chatRoutes];
