import { errors, type PolarCore } from "@polar-sh/sdk/2026-10";
import {
	createCustomers,
	getCustomers,
	getExternalCustomers,
	iterListCustomers,
	updateCustomers,
} from "@polar-sh/sdk/2026-10/services/customers";
import { APIError } from "better-auth/api";

export type PolarUser = {
	id: string;
	email: string;
	name: string;
	emailVerified: boolean;
	isAnonymous?: boolean;
};

export function requireVerifiedBillingUser(
	session: { user: PolarUser; session: unknown } | null,
): PolarUser {
	if (!session?.session || session.user.isAnonymous) {
		throw new APIError("UNAUTHORIZED", {
			code: "UNAUTHORIZED",
			message: "Sign in to manage billing",
		});
	}
	if (session.user.emailVerified !== true) {
		throw new APIError("FORBIDDEN", {
			code: "EMAIL_NOT_VERIFIED",
			message: "Verify your email before managing billing",
		});
	}
	return session.user;
}

function conflict(message: string): never {
	throw new APIError("CONFLICT", { code: "POLAR_CUSTOMER_CONFLICT", message });
}

/** Only server-confirmed email ownership permits a legacy email-based claim. */
export async function ensurePolarCustomer(client: PolarCore, user: PolarUser) {
	if (user.emailVerified !== true || user.isAnonymous) return;
	try {
		const getLinked = async () => {
			try {
				const customer = await getExternalCustomers(client)(user.id);
				if (
					customer.type !== "individual" ||
					customer.external_id !== user.id
				) {
					conflict("Polar customer is not linked to this individual user");
				}
				return customer;
			} catch (error) {
				if (error instanceof errors.ResourceNotFound) return null;
				throw error;
			}
		};
		// A canonical external ID also handles verified users whose email changed.
		if (await getLinked()) return;
		const individuals = [];
		let hasTeam = false;
		for await (const customer of iterListCustomers(client)({
			email: user.email,
		})) {
			if (customer.email?.toLowerCase() !== user.email.toLowerCase()) {
				conflict("Polar returned a customer with a different email");
			}
			if (customer.type === "individual") individuals.push(customer);
			else hasTeam = true;
		}
		if (individuals.length > 1) {
			conflict(
				"Multiple Polar customers match this email; manual resolution required",
			);
		}
		const existing = individuals[0];
		if (!existing && hasTeam)
			conflict("A team customer already uses this email");
		if (existing?.external_id === user.id) return;
		if (existing && existing.external_id !== null) {
			conflict("Polar customer is already linked to a different user");
		}
		try {
			if (existing) {
				// Recheck immediately before claiming. Polar makes a set external_id immutable.
				const current = await getCustomers(client)(existing.id);
				if (
					current.type !== "individual" ||
					current.email.toLowerCase() !== user.email.toLowerCase()
				) {
					conflict("Polar customer changed before it could be linked");
				}
				if (current.external_id === user.id) return;
				if (current.external_id !== null)
					conflict("Polar customer is already linked to a different user");
				await updateCustomers(client)(current.id, { external_id: user.id });
			} else {
				await createCustomers(client)({
					type: "individual",
					email: user.email,
					name: user.name,
					external_id: user.id,
				});
			}
		} catch (error) {
			if (error instanceof APIError) throw error;
			// Concurrent ensures or a lost mutation response may already have succeeded.
			if (await getLinked()) return;
			throw error;
		}
	} catch (error) {
		if (error instanceof APIError) throw error;
		throw new APIError("INTERNAL_SERVER_ERROR", {
			code: "POLAR_CUSTOMER_SYNC_FAILED",
			message: "Unable to synchronize billing customer; please retry",
		});
	}
}
