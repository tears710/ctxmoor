CREATE TRIGGER skill_packs_no_delete BEFORE DELETE ON skill_packs
BEGIN SELECT RAISE(ABORT, 'Skill versions cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER skill_packs_no_replace BEFORE INSERT ON skill_packs
WHEN EXISTS (SELECT 1 FROM skill_packs WHERE id = NEW.id OR (name = NEW.name AND version = NEW.version))
BEGIN SELECT RAISE(ABORT, 'Skill versions cannot be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER mcp_servers_no_delete BEFORE DELETE ON mcp_servers
BEGIN SELECT RAISE(ABORT, 'MCP versions cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER mcp_servers_no_replace BEFORE INSERT ON mcp_servers
WHEN EXISTS (SELECT 1 FROM mcp_servers WHERE id = NEW.id OR (name = NEW.name AND version = NEW.version))
BEGIN SELECT RAISE(ABORT, 'MCP versions cannot be replaced'); END;
