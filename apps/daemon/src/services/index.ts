import type { SecretStore } from "../broker/secret-store";
import { KeychainSecretStore } from "../broker/secret-store";
import type { DaemonDatabase } from "../db";
import { ActionService } from "./actions";
import { AgentService } from "./agents";
import { AuditService } from "./audit";
import { CredentialService } from "./credentials";
import { GrantService } from "./grants";
import { LeaseService } from "./leases";
import { PackService } from "./packs";
import { PersonalTokenService } from "./personal-tokens";
import { RegistryService } from "./registry";
import { type ScanOptions, ScanService } from "./scan";

export function createServices(
	database: DaemonDatabase,
	options: {
		now?: () => number;
		secretStore?: SecretStore;
		scan?: ScanOptions;
	} = {},
) {
	return {
		agents: new AgentService(database, options),
		audit: new AuditService(database, options),
		credentials: new CredentialService(
			database,
			options.secretStore ?? new KeychainSecretStore(),
			options,
		),
		grants: new GrantService(database, options),
		leases: new LeaseService(database, options),
		packs: new PackService(database, options),
		personalTokens: new PersonalTokenService(database, options),
		registry: new RegistryService(database, options),
		scan: new ScanService(database, { ...options.scan, now: options.now }),
		actions: new ActionService(database, options),
	};
}

export type Services = ReturnType<typeof createServices>;
