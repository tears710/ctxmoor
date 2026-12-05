import { createDaemonApp } from "../src/app";
import { createDatabase } from "../src/db";
import { migrateDatabase } from "../src/db/migrate";

const database = createDatabase(":memory:");
await migrateDatabase(database);

export default createDaemonApp(database);
