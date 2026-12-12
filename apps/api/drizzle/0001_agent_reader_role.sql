-- WHY: the Research and Report agents let an AI choose which database queries
-- to run. To make sure the AI can NEVER change or delete data (even by
-- mistake), those queries run as this role, which may only SELECT.
-- It also cannot read the users table (password hashes) or feedback.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_reader') THEN
    CREATE ROLE agent_reader NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO agent_reader;
--> statement-breakpoint
GRANT SELECT ON studies, questions, interviews, messages, signals, reports TO agent_reader;
--> statement-breakpoint
-- the app's own login role must be allowed to switch into agent_reader (SET ROLE)
GRANT agent_reader TO CURRENT_USER;
