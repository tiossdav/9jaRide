/**
 * The least a driver's wallet must hold to go online and to be offered a trip: ₦1,000 unless MIN_ONLINE_BALANCE_KOBO says otherwise
 * (0 switches the rule off). Read on every call so a changed setting applies without a restart of the code that uses it.
 */
export const minOnlineBalanceKobo = (): number => Number(process.env.MIN_ONLINE_BALANCE_KOBO ?? 100_000);
