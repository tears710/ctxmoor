import { handle } from "@hono/node-server/vercel";
import { app } from "../src/app";

export const runtime = "nodejs";

export default handle(app);
