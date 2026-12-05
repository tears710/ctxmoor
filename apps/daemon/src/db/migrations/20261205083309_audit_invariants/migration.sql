CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
--> statement-breakpoint
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
--> statement-breakpoint
CREATE TRIGGER audit_events_no_replace BEFORE INSERT ON audit_events
WHEN EXISTS (SELECT 1 FROM audit_events WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
--> statement-breakpoint
CREATE TRIGGER activation_evidence_no_update BEFORE UPDATE ON activation_evidence
BEGIN SELECT RAISE(ABORT, 'Activation evidence is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER activation_evidence_no_delete BEFORE DELETE ON activation_evidence
BEGIN SELECT RAISE(ABORT, 'Activation evidence is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER activation_evidence_no_replace BEFORE INSERT ON activation_evidence
WHEN EXISTS (SELECT 1 FROM activation_evidence WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'Activation evidence is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER skill_packs_versioned_content BEFORE UPDATE OF id, name, version, source_path, manifest_json, compatible_agents_json ON skill_packs
BEGIN SELECT RAISE(ABORT, 'Skill content changes require a new version'); END;
--> statement-breakpoint
CREATE TRIGGER mcp_servers_versioned_content BEFORE UPDATE OF id, name, version, transport, endpoint, command_json, tools_json, credential_id, owner_agent_id ON mcp_servers
BEGIN SELECT RAISE(ABORT, 'MCP content changes require a new version'); END;
