import { payoutBalance, WalletMovement } from './payout-balance';

const m = (kind: string, amountKobo: number): WalletMovement => ({ kind, amountKobo });

describe('payoutBalance: only wallet trips are paid out', () => {
  it('a wallet trip is payable', () => {
    expect(payoutBalance([m('trip_wallet', 150_000)])).toEqual({ payableKobo: 150_000, keptForFeesKobo: 0, owedKobo: 0, walletKobo: 150_000 });
  });

  it('a cash trip adds nothing and its fees come off the earnings', () => {
    const b = payoutBalance([m('trip_wallet', 150_000), m('trip_cash', -35_000)]);
    expect(b.payableKobo).toBe(115_000);
    expect(b.owedKobo).toBe(0);
  });

  it('a cash trip alone leaves a debt, nothing to pay out', () => {
    const b = payoutBalance([m('trip_cash', -35_000)]);
    expect(b).toEqual({ payableKobo: 0, keptForFeesKobo: 0, owedKobo: 35_000, walletKobo: -35_000 });
  });

  it('a top-up is never payable: it is kept for cash-trip fees', () => {
    const b = payoutBalance([m('topup', 500_000)]);
    expect(b).toEqual({ payableKobo: 0, keptForFeesKobo: 500_000, owedKobo: 0, walletKobo: 500_000 });
  });

  it('cash-trip fees use the top-up first, so earnings stay payable', () => {
    const b = payoutBalance([m('trip_wallet', 150_000), m('topup', 100_000), m('trip_cash', -35_000)]);
    expect(b.payableKobo).toBe(150_000);
    expect(b.keptForFeesKobo).toBe(65_000);
  });

  it('a top-up pays a debt first and only the rest is kept', () => {
    const b = payoutBalance([m('trip_cash', -30_000), m('topup', 100_000)]);
    expect(b).toEqual({ payableKobo: 0, keptForFeesKobo: 70_000, owedKobo: 0, walletKobo: 70_000 });
  });

  it('wallet earnings pay a debt before anything becomes payable', () => {
    const b = payoutBalance([m('trip_cash', -30_000), m('trip_wallet', 100_000)]);
    expect(b.payableKobo).toBe(70_000);
    expect(b.owedKobo).toBe(0);
  });

  it('a payout comes out of earnings, not out of the top-up', () => {
    const b = payoutBalance([m('trip_wallet', 200_000), m('topup', 50_000), m('payout_request', -200_000)]);
    expect(b).toEqual({ payableKobo: 0, keptForFeesKobo: 50_000, owedKobo: 0, walletKobo: 50_000 });
  });

  it('a failed payout returns to earnings', () => {
    const b = payoutBalance([m('trip_wallet', 200_000), m('payout_request', -200_000), m('payout_reverse', 200_000)]);
    expect(b.payableKobo).toBe(200_000);
  });

  it('bonuses and other credits count as earnings', () => {
    expect(payoutBalance([m('bonus', 10_000)]).payableKobo).toBe(10_000);
  });

  it('payable plus kept minus owed is always the wallet balance', () => {
    const list = [m('trip_wallet', 90_000), m('trip_cash', -40_000), m('topup', 20_000), m('trip_cash', -80_000), m('payout_request', -5_000), m('bonus', 7_000)];
    const b = payoutBalance(list);
    expect(b.payableKobo + b.keptForFeesKobo - b.owedKobo).toBe(list.reduce((s, x) => s + x.amountKobo, 0));
  });
});
