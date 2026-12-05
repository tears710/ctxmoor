import { createAuth } from "@ctxmoor/auth";
import { createDb } from "@ctxmoor/db";

import { desktopOrigins, ENV } from "./env.server";
import { polarWebhookHandlers } from "./polar-webhooks";

export const db = createDb(ENV, { neonDnsFix: !process.env.VERCEL });
export const auth = createAuth(ENV, db, desktopOrigins, polarWebhookHandlers);
