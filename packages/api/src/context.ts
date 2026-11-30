import type { Session } from "@open-workbench/auth";
import type { Database } from "@open-workbench/db";

export type Context = {
  session: Session | null;
  db: Database;
};
