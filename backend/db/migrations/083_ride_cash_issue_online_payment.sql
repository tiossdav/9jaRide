-- A rider who owes for an unpaid cash trip can pay it in the app. These columns record how and when it was settled, for the audit trail.
-- Additive: new nullable columns on the table added in 082.
ALTER TABLE ride_cash_issues ADD COLUMN pay_reference text;
ALTER TABLE ride_cash_issues ADD COLUMN paid_online_at timestamptz;
ALTER TABLE ride_cash_issues ADD COLUMN settled_via text;
ALTER TABLE ride_cash_issues ADD COLUMN settled_method text;
