import { createAuth } from "@open-workbench/auth";
import { createDb } from "@open-workbench/db";

import { ENV, desktopOrigins } from "./env.server";

export const db = createDb(ENV);
export const auth = createAuth(ENV, db, desktopOrigins);
