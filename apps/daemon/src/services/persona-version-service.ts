import { and, desc, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import {
	type PersonaVersionStatus,
	personaVersions,
	twins,
} from "../db/schema";
import { ContextError } from "./errors";
import { newId } from "./ids";

export interface PersonaVersionDto {
	id: string;
	twinId: string;
	version: number;
	content: string;
	status: PersonaVersionStatus;
	parentVersionId: string | null;
	note: string | null;
	proposedBy: string;
	decidedBy: string | null;
	decidedAt: number | null;
	trialStartedAt: number | null;
	createdAt: number;
}

const MAX_CONTENT = 4000;

type Row = typeof personaVersions.$inferSelect;
type Transaction = Parameters<Parameters<DaemonDatabase["transaction"]>[0]>[0];

function toDto(row: Row): PersonaVersionDto {
	return {
		id: row.id,
		twinId: row.twinId,
		version: row.version,
		content: row.content,
		status: row.status,
		parentVersionId: row.parentVersionId,
		note: row.note,
		proposedBy: row.proposedBy,
		decidedBy: row.decidedBy,
		decidedAt: row.decidedAt,
		trialStartedAt: row.trialStartedAt,
		createdAt: row.createdAt,
	};
}

function requireTwin(
	db: DaemonDatabase,
	twinId: string,
): typeof twins.$inferSelect {
	const twin = db.select().from(twins).where(eq(twins.id, twinId)).get();
	if (!twin) {
		throw new ContextError("NOT_FOUND", `twin not found: ${twinId}`);
	}
	return twin;
}

function latest(
	db: DaemonDatabase | Transaction,
	twinId: string,
): Row | undefined {
	return db
		.select()
		.from(personaVersions)
		.where(eq(personaVersions.twinId, twinId))
		.all()
		.sort((left, right) => right.version - left.version)[0];
}

function baseline(tx: Transaction, twinId: string, at: number): void {
	if (latest(tx, twinId)) return;
	const twin = tx.select().from(twins).where(eq(twins.id, twinId)).get();
	if (!twin) {
		throw new ContextError("NOT_FOUND", `twin not found: ${twinId}`);
	}
	tx.insert(personaVersions)
		.values({
			id: newId("pver", at),
			twinId,
			version: 1,
			content: twin.persona ?? "",
			status: "active",
			parentVersionId: null,
			note: "baseline",
			proposedBy: "system",
			decidedBy: "system",
			decidedAt: at,
			trialStartedAt: null,
			createdAt: at,
			updatedAt: at,
		})
		.run();
}

export function listPersonaVersions(
	db: DaemonDatabase,
	twinId: string,
	now: () => number = Date.now,
): PersonaVersionDto[] {
	requireTwin(db, twinId);
	db.transaction((tx) => baseline(tx, twinId, now()));
	return db
		.select()
		.from(personaVersions)
		.where(eq(personaVersions.twinId, twinId))
		.orderBy(desc(personaVersions.version))
		.all()
		.map(toDto);
}

export function proposePersonaVersion(
	db: DaemonDatabase,
	input: {
		twinId: string;
		content: string;
		note?: string;
		proposedBy: string;
	},
	now: () => number = Date.now,
): PersonaVersionDto {
	requireTwin(db, input.twinId);
	const content = input.content.trim();
	if (!content || content.length > MAX_CONTENT) {
		throw new ContextError(
			"INVALID_INPUT",
			"persona content is empty or too long",
		);
	}
	const at = now();
	return db.transaction((tx) => {
		baseline(tx, input.twinId, at);
		const rows = tx
			.select()
			.from(personaVersions)
			.where(eq(personaVersions.twinId, input.twinId))
			.all();
		if (
			rows.some((row) => row.status === "proposed" || row.status === "trial")
		) {
			throw new ContextError(
				"INVALID_STATE",
				"one persona proposal is already in flight",
			);
		}
		const current = rows.sort((left, right) => right.version - left.version)[0];
		const version = (current?.version ?? 0) + 1;
		const row = {
			id: newId("pver", at),
			twinId: input.twinId,
			version,
			content,
			status: "proposed" as const,
			parentVersionId: current?.id ?? null,
			note: input.note?.trim().slice(0, 500) || null,
			proposedBy: input.proposedBy,
			decidedBy: null,
			decidedAt: null,
			trialStartedAt: null,
			createdAt: at,
			updatedAt: at,
		};
		tx.insert(personaVersions).values(row).run();
		return toDto(row);
	});
}

function requireVersion(db: DaemonDatabase | Transaction, id: string): Row {
	const row = db
		.select()
		.from(personaVersions)
		.where(eq(personaVersions.id, id))
		.get();
	if (!row) {
		throw new ContextError("NOT_FOUND", `persona version not found: ${id}`);
	}
	return row;
}

function applyPersona(
	tx: Transaction,
	twinId: string,
	content: string,
	at: number,
): void {
	tx.update(twins)
		.set({ persona: content || null, updatedAt: at })
		.where(eq(twins.id, twinId))
		.run();
}

function activeContent(tx: Transaction, twinId: string): string {
	return (
		tx
			.select()
			.from(personaVersions)
			.where(eq(personaVersions.twinId, twinId))
			.all()
			.find((row) => row.status === "active")?.content ?? ""
	);
}

export function approvePersonaVersion(
	db: DaemonDatabase,
	id: string,
	decidedBy: string,
	now: () => number = Date.now,
): PersonaVersionDto {
	const at = now();
	return db.transaction((tx) => {
		const row = requireVersion(tx, id);
		if (row.status !== "proposed") {
			throw new ContextError(
				"INVALID_STATE",
				"only proposed versions can be approved",
			);
		}
		tx.update(personaVersions)
			.set({
				status: "trial",
				trialStartedAt: at,
				decidedBy,
				decidedAt: at,
				updatedAt: at,
			})
			.where(eq(personaVersions.id, id))
			.run();
		applyPersona(tx, row.twinId, row.content, at);
		return toDto({
			...row,
			status: "trial",
			trialStartedAt: at,
			decidedBy,
			decidedAt: at,
			updatedAt: at,
		});
	});
}

export function acceptPersonaVersion(
	db: DaemonDatabase,
	id: string,
	decidedBy: string,
	now: () => number = Date.now,
): PersonaVersionDto {
	const at = now();
	return db.transaction((tx) => {
		const row = requireVersion(tx, id);
		if (row.status !== "trial") {
			throw new ContextError(
				"INVALID_STATE",
				"only trial versions can be accepted",
			);
		}
		tx.update(personaVersions)
			.set({ status: "archived", updatedAt: at })
			.where(
				and(
					eq(personaVersions.twinId, row.twinId),
					eq(personaVersions.status, "active"),
				),
			)
			.run();
		tx.update(personaVersions)
			.set({
				status: "active",
				decidedBy,
				decidedAt: at,
				updatedAt: at,
			})
			.where(eq(personaVersions.id, id))
			.run();
		applyPersona(tx, row.twinId, row.content, at);
		return toDto({
			...row,
			status: "active",
			decidedBy,
			decidedAt: at,
			updatedAt: at,
		});
	});
}

export function rejectPersonaVersion(
	db: DaemonDatabase,
	id: string,
	decidedBy: string,
	now: () => number = Date.now,
): PersonaVersionDto {
	const at = now();
	return db.transaction((tx) => {
		const row = requireVersion(tx, id);
		if (row.status !== "proposed" && row.status !== "trial") {
			throw new ContextError(
				"INVALID_STATE",
				"only proposed or trial versions can be rejected",
			);
		}
		tx.update(personaVersions)
			.set({
				status: "rejected",
				decidedBy,
				decidedAt: at,
				updatedAt: at,
			})
			.where(eq(personaVersions.id, id))
			.run();
		if (row.status === "trial") {
			applyPersona(tx, row.twinId, activeContent(tx, row.twinId), at);
		}
		return toDto({
			...row,
			status: "rejected",
			decidedBy,
			decidedAt: at,
			updatedAt: at,
		});
	});
}

export function rollbackPersonaVersion(
	db: DaemonDatabase,
	twinId: string,
	decidedBy: string,
	now: () => number = Date.now,
): PersonaVersionDto {
	requireTwin(db, twinId);
	const at = now();
	return db.transaction((tx) => {
		baseline(tx, twinId, at);
		const rows = tx
			.select()
			.from(personaVersions)
			.where(eq(personaVersions.twinId, twinId))
			.all();
		const current = rows
			.filter((row) => row.status === "active")
			.sort((left, right) => right.version - left.version)[0];
		if (!current?.parentVersionId) {
			throw new ContextError(
				"INVALID_STATE",
				"no previous persona version to roll back to",
			);
		}
		const target = requireVersion(tx, current.parentVersionId);
		const version =
			(rows.sort((left, right) => right.version - left.version)[0]?.version ??
				0) + 1;
		for (const row of rows.filter((entry) => entry.status === "active")) {
			tx.update(personaVersions)
				.set({ status: "archived", updatedAt: at })
				.where(eq(personaVersions.id, row.id))
				.run();
		}
		const next = {
			id: newId("pver", at),
			twinId,
			version,
			content: target.content,
			status: "active" as const,
			parentVersionId: current.id,
			note: `rollback to v${target.version}`,
			proposedBy: decidedBy,
			decidedBy,
			decidedAt: at,
			trialStartedAt: null,
			createdAt: at,
			updatedAt: at,
		};
		tx.insert(personaVersions).values(next).run();
		applyPersona(tx, twinId, next.content, at);
		return toDto(next);
	});
}
