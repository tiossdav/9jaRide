-- contract: approved widens the rule on a team member's role to also allow 'partner' (a read-only business partner); every role allowed before stays allowed, and the previous release never writes the new one
-- A business partner signs in to the admin portal to look at agreed summaries and can change nothing. The server enforces "look only" (auth.guard.ts); this
-- only lets the new role be stored. Like a team member of any other role, a partner belongs to no single business (business_id stays empty).
ALTER TABLE staff_users DROP CONSTRAINT IF EXISTS staff_users_role_check;
ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_check CHECK (role IN ('support', 'finance', 'admin', 'business', 'partner'));
