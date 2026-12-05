import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
	CLOUD_SCHEMA_VERSION,
	DAEMON_SCHEMA_VERSION,
} from "../packages/core/src/version.generated";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

const targets = [
	{
		label: "cloud",
		path: "packages/db/src/migrations",
		expected: CLOUD_SCHEMA_VERSION,
	},
	{
		label: "daemon",
		path: "apps/daemon/src/db/migrations",
		expected: DAEMON_SCHEMA_VERSION,
	},
];

function fail(message: string): never {
	throw new Error(`[${message}]`);
}

for (const target of targets) {
	const directory = join(repoRoot, target.path);
	if (existsSync(join(directory, "meta", "_journal.json"))) {
		fail(
			`${target.label}: meta/_journal.json is not supported by drizzle 1.0.0-rc.5`,
		);
	}

	const names = readdirSync(directory, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();

	if (names.length !== target.expected) {
		fail(
			`${target.label}: expected ${target.expected} migrations, found ${names.length}. Run version:sync after adding migrations.`,
		);
	}

	let previous = "";
	for (const name of names) {
		if (!/^\d{14}_/.test(name)) {
			fail(`${target.label}: migration "${name}" lacks a timestamp prefix`);
		}
		if (previous && name <= previous) {
			fail(
				`${target.label}: migration "${name}" does not sort after "${previous}"`,
			);
		}
		previous = name;

		for (const file of ["migration.sql", "snapshot.json"]) {
			const path = join(directory, name, file);
			if (!existsSync(path)) {
				fail(`${target.label}: "${name}" is missing ${file}`);
			}
			if (statSync(path).size === 0) {
				fail(`${target.label}: "${name}/${file}" is empty`);
			}
		}
		JSON.parse(readFileSync(join(directory, name, "snapshot.json"), "utf8"));
	}
}

console.log(
	`Migrations match generated schema versions (cloud ${CLOUD_SCHEMA_VERSION}, daemon ${DAEMON_SCHEMA_VERSION})`,
);
