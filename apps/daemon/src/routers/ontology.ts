import { scopesSchema } from "@ctxmoor/core";
import { z } from "zod";
import { newId } from "../services/ids";
import { OntologyService } from "../services/ontology-service";
import { type DaemonContext, domainProcedure, router } from "../trpc/init";

function service(ctx: DaemonContext): OntologyService {
	return new OntologyService({ db: ctx.db });
}

const scopeFilter = z.array(z.string().min(1)).optional();

const searchInput = z.object({
	query: z.string().optional(),
	type: z.string().optional(),
	limit: z.number().int().min(1).max(200).optional(),
	scopes: scopeFilter,
});

const entityInput = z.object({
	id: z.string().min(1),
	scopes: scopeFilter,
});

const neighborsInput = entityInput.extend({
	depth: z.number().int().min(1).max(3).optional(),
});

const aliasMatchInput = z.object({
	name: z.string().min(1).max(200),
	matchType: z.enum(["exact", "close", "broad", "narrow"]),
});

const businessEntityInput = z.object({
	type: z.string().min(1),
	name: z.string().min(1).max(120),
	aliases: z.array(z.string().min(1)).max(20).optional(),
	aliasMatches: z.array(aliasMatchInput).max(20).optional(),
	attributes: z.record(z.string(), z.unknown()).optional(),
	scopes: scopesSchema.optional(),
});

const businessRelationInput = z.object({
	type: z.string().min(1),
	from: z.string().min(1),
	to: z.string().min(1),
	attributes: z.record(z.string(), z.unknown()).optional(),
});

const businessDeleteInput = z.object({
	id: z.string().min(1),
});

function auditBusiness(
	ctx: DaemonContext,
	action: string,
	id: string,
	extra: Record<string, unknown>,
): void {
	ctx.services?.audit.record({
		traceId: newId("trace"),
		actor: "owner",
		kind: "writeback",
		result: "ok",
		ref: `ontology.business.${action}:${id}`,
		policy: { origin: "manual", ...extra },
	});
}

/** `undefined` scopes means the control plane sees the whole ontology. */
function scopeOf(scopes: string[] | undefined) {
	return scopes === undefined ? null : scopesSchema.parse(scopes);
}

export const ontologyRouter = router({
	rebuild: domainProcedure.mutation(({ ctx }) => service(ctx).rebuild()),

	stats: domainProcedure
		.input(z.object({ scopes: scopeFilter }).optional())
		.query(({ ctx, input }) => service(ctx).stats(scopeOf(input?.scopes))),

	terms: domainProcedure.query(({ ctx }) => service(ctx).terms()),

	version: domainProcedure
		.input(z.object({ scopes: scopeFilter }).optional())
		.query(({ ctx, input }) => service(ctx).version(scopeOf(input?.scopes))),

	search: domainProcedure
		.input(searchInput)
		.query(({ ctx, input }) =>
			service(ctx).search(
				{ query: input.query, type: input.type, limit: input.limit },
				scopeOf(input.scopes),
			),
		),

	get: domainProcedure
		.input(entityInput)
		.query(({ ctx, input }) =>
			service(ctx).get(input.id, scopeOf(input.scopes)),
		),

	neighbors: domainProcedure
		.input(neighborsInput)
		.query(({ ctx, input }) =>
			service(ctx).neighbors(input.id, scopeOf(input.scopes), input.depth),
		),

	export: domainProcedure
		.input(z.object({ scopes: scopeFilter }).optional())
		.query(({ ctx, input }) =>
			service(ctx).exportJsonLd(scopeOf(input?.scopes)),
		),

	/** Business ontology: blueprint + owner-authored entities/relations. */
	business: router({
		model: domainProcedure.query(({ ctx }) => service(ctx).businessModel()),

		list: domainProcedure.query(({ ctx }) => service(ctx).businessList()),

		createEntity: domainProcedure
			.input(businessEntityInput)
			.mutation(({ ctx, input }) => {
				const entity = service(ctx).createBusinessEntity(input);
				auditBusiness(ctx, "entity.create", entity.id, {
					type: entity.type,
					name: entity.name,
				});
				return entity;
			}),

		deleteEntity: domainProcedure
			.input(businessDeleteInput)
			.mutation(({ ctx, input }) => {
				service(ctx).deleteBusinessEntity(input.id);
				auditBusiness(ctx, "entity.delete", input.id, {});
				return { ok: true };
			}),

		createRelation: domainProcedure
			.input(businessRelationInput)
			.mutation(({ ctx, input }) => {
				const relation = service(ctx).createBusinessRelation(input);
				auditBusiness(ctx, "relation.create", relation.id, {
					type: relation.type,
					from: relation.fromEntityId,
					to: relation.toEntityId,
				});
				return relation;
			}),

		deleteRelation: domainProcedure
			.input(businessDeleteInput)
			.mutation(({ ctx, input }) => {
				service(ctx).deleteBusinessRelation(input.id);
				auditBusiness(ctx, "relation.delete", input.id, {});
				return { ok: true };
			}),
	}),
});
