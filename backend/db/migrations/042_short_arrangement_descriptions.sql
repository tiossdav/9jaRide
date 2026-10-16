-- The three ways to drive are shown as titles with a small information icon; the description appears only when the icon is pressed, so it is
-- one short sentence now. Data only: no table or column changes, so an older application image is unaffected.
UPDATE vehicle_arrangements SET description = 'You own your car outright. No vehicle repayment applies.' WHERE code = 'own';
UPDATE vehicle_arrangements SET description = 'An agreed percentage of daily earnings goes toward your outstanding car payment.' WHERE code = 'own_payment_plan';
UPDATE vehicle_arrangements SET description = 'The administrator assigns your vehicle and sets the repayment plan.' WHERE code = 'business_vehicle';
