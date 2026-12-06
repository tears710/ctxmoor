import { z } from "zod";
import { idSchema, jsonObjectSchema, scopesSchema } from "./common";

export const packStatusSchema = z.enum([
	"draft",
	"preview",
	"active",
	"expired",
	"revoked",
]);
export type PackStatus = z.infer<typeof packStatusSchema>;

/** `context_packs`: activation requires a TTL and non-empty scopes. */
export const contextPackSchema = z
	.object({
		id: idSchema,
		task: z.string().min(1),
		persona: z.string().nullable(),
		templateId: idSchema.nullable(),
		scopes: scopesSchema,
		capabilityRefs: z.array(idSchema),
		grantIds: z.array(idSchema),
		policy: jsonObjectSchema,
		ttlSeconds: z.number().int().positive(),
		tokenBudget: z.number().int().nonnegative(),
		status: packStatusSchema,
	})
	.refine(
		(pack) =>
			pack.status !== "active" ||
			(pack.ttlSeconds > 0 && pack.scopes.length > 0),
		{
			message: "active packs require ttlSeconds > 0 and at least one scope",
			path: ["status"],
		},
	);

/** Pack activation ceiling used by LeaseIssuer (spec §6.3). */
export const PACK_MAX_TTL_SECONDS = 24 * 60 * 60;

export type ContextPack = z.infer<typeof contextPackSchema>;
