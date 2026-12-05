import type { Session } from "@ctxmoor/auth";
import type { Database } from "@ctxmoor/db";

export type Context = {
  session: Session | null;
  db: Database;
};
