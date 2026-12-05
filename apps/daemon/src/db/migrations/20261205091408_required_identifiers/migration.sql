CREATE TRIGGER scan_runs_id_insert BEFORE INSERT ON scan_runs
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER scan_runs_id_update BEFORE UPDATE OF id ON scan_runs
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER agent_clients_id_insert BEFORE INSERT ON agent_clients
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER agent_clients_id_update BEFORE UPDATE OF id ON agent_clients
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER skill_packs_id_insert BEFORE INSERT ON skill_packs
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER skill_packs_id_update BEFORE UPDATE OF id ON skill_packs
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER mcp_servers_id_insert BEFORE INSERT ON mcp_servers
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER mcp_servers_id_update BEFORE UPDATE OF id ON mcp_servers
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER credential_bindings_id_insert BEFORE INSERT ON credential_bindings
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER credential_bindings_id_update BEFORE UPDATE OF id ON credential_bindings
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER agent_grants_id_insert BEFORE INSERT ON agent_grants
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER agent_grants_id_update BEFORE UPDATE OF id ON agent_grants
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER tool_grants_id_insert BEFORE INSERT ON tool_grants
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER tool_grants_id_update BEFORE UPDATE OF id ON tool_grants
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER context_packs_id_insert BEFORE INSERT ON context_packs
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER context_packs_id_update BEFORE UPDATE OF id ON context_packs
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER runtime_leases_id_insert BEFORE INSERT ON runtime_leases
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER runtime_leases_id_update BEFORE UPDATE OF id ON runtime_leases
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER activation_evidence_id_insert BEFORE INSERT ON activation_evidence
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER activation_evidence_id_update BEFORE UPDATE OF id ON activation_evidence
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER action_requests_id_insert BEFORE INSERT ON action_requests
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER action_requests_id_update BEFORE UPDATE OF id ON action_requests
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER audit_events_id_insert BEFORE INSERT ON audit_events
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
--> statement-breakpoint
CREATE TRIGGER audit_events_id_update BEFORE UPDATE OF id ON audit_events
WHEN NEW.id IS NULL OR length(trim(NEW.id)) = 0
BEGIN SELECT RAISE(ABORT, 'Record identifier is required'); END;
