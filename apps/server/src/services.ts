import { createAuth } from "@open-workbench/auth";
import { createDb } from "@open-workbench/db";
import { installNeonDnsFix } from "@open-workbench/db/dns-fix";

import { desktopOrigins, ENV } from "./env.server";
import { polarWebhookHandlers } from "./polar-webhooks";

installNeonDnsFix();

export const db = createDb(ENV);
export const auth = createAuth(ENV, db, desktopOrigins, polarWebhookHandlers);
