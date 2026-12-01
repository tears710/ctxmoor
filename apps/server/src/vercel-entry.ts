import { handle } from "@hono/node-server/vercel";

import app from "./index";

export const runtime = "nodejs";

export default handle(app);
