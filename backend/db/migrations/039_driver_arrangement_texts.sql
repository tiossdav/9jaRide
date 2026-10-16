-- The three ways a driver describes their vehicle when signing up, in their final wording. The apps (Android, iOS) and the website
-- show `name` and `description` straight from this table, so this one change updates every screen, including apps already installed.
-- Each description is: what the driver is saying, what it means, then "Earnings:" (how money is recorded). Paragraphs are separated
-- by a blank line.
--
-- The codes do not change (own, third_party, business_vehicle), so every existing application, vehicle and agreement keeps working:
--   own               -> My Car - Fully Paid
--   third_party       -> My Car - Payment in Progress   (the driver chooses the share of earnings that goes toward the car)
--   business_vehicle  -> Business Vehicle
-- The older "platform_plan" stays inactive and is not shown; it is kept only for records that already use it.

UPDATE vehicle_arrangements SET sort_order = 1, name = 'My Car — Fully Paid', description = $t$I own my vehicle outright.

The vehicle belongs to me, and I have no outstanding payment to make toward acquiring it.

Earnings: No vehicle repayment deduction. Only the applicable 9jaRide Pro service charge and other legitimate, disclosed charges apply.$t$
WHERE code = 'own';

UPDATE vehicle_arrangements SET sort_order = 2, name = 'My Car — Payment in Progress', description = $t$I am still paying for my vehicle.

The vehicle is assigned to me or being acquired by me, but I have not completed the agreed purchase or repayment. I choose or agree to a percentage of my earnings to set aside toward the remaining vehicle payment.

Earnings: The agreed amount is recorded separately as my vehicle payment contribution. It is not company revenue, a service charge, or part of the amount shared with a vehicle-owning business.$t$
WHERE code = 'third_party';

UPDATE vehicle_arrangements SET sort_order = 3, name = 'Business Vehicle', description = $t$I drive a vehicle provided by a business.

A business or fleet partner provides the vehicle under an agreed arrangement. The driver is required to contribute toward the vehicle's repayment or other agreed vehicle-related obligation.

Earnings: The configured vehicle repayment is recorded separately from the 9jaRide Pro service charge and any business or fleet revenue share.$t$
WHERE code = 'business_vehicle';

-- keeps the sort order unambiguous (it shared 2 with business_vehicle)
UPDATE vehicle_arrangements SET sort_order = 4 WHERE code = 'platform_plan';
