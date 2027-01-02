import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCommissionDocId,
  buildResellerPayoutSummaries,
  buildResellerPayoutsCsv,
  buildUpiPaymentUri,
  computeCommissionAmount,
  computeEarningsEstimate,
  computeEffectiveSubscriptionState,
  computeExtendedExpiryMs,
  computeNetExGstSoftwareRevenue,
  computeResellerPayoutTotals,
  computeTieredResellerCommission,
  computeYearlyPrice,
  computeYearlySavings,
  DEFAULT_SUBSCRIPTION_CONFIG,
  filterCommissionsByPayoutStatus,
  filterResellerSummariesByPayoutStatus,
  generateReferralCode,
  getYouTubeEmbedUrl,
  hasPriorApprovedPayment,
  isValidUpiId,
  isValidUtrNumber,
  mergeSubscriptionConfig,
  validateSubscriptionConfig,
} from './subscription.ts';
import type { ResellerCommission, UserProfile } from '../types/models.ts';

test('defaults to 60% first sale and 50% ongoing renewal on net ex-GST software revenue', () => {
  assert.equal(DEFAULT_SUBSCRIPTION_CONFIG.resellerCommissionPercent, 60);
  assert.equal(DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent, 50);
  assert.equal(computeYearlyPrice(99, 10), 1069);
  assert.equal(computeYearlySavings(99, 10), 119);

  // First approved software payment (60% strictly on net ex-GST software revenue)
  const firstMonthly = computeTieredResellerCommission({
    amountPaid: 99,
    isRenewal: false,
    config: DEFAULT_SUBSCRIPTION_CONFIG,
  });
  assert.equal(firstMonthly.commissionType, 'first_sale');
  assert.equal(firstMonthly.commissionPercentApplied, 60);
  assert.equal(firstMonthly.commissionAmount, 59.4);

  const firstYearly999 = computeTieredResellerCommission({
    amountPaid: 999,
    isRenewal: false,
    config: DEFAULT_SUBSCRIPTION_CONFIG,
  });
  assert.equal(firstYearly999.commissionType, 'first_sale');
  assert.equal(firstYearly999.commissionPercentApplied, 60);
  assert.equal(firstYearly999.commissionAmount, 599.4);

  assert.equal(computeCommissionAmount(1069, 60), 641.4);

  // Subsequent ongoing renewals (50% strictly on net ex-GST software revenue)
  const renewalMonthly = computeTieredResellerCommission({
    amountPaid: 99,
    isRenewal: true,
    config: DEFAULT_SUBSCRIPTION_CONFIG,
  });
  assert.equal(renewalMonthly.commissionType, 'renewal');
  assert.equal(renewalMonthly.commissionPercentApplied, 50);
  assert.equal(renewalMonthly.commissionAmount, 49.5);

  const renewalYearly999 = computeTieredResellerCommission({
    amountPaid: 999,
    isRenewal: true,
    config: DEFAULT_SUBSCRIPTION_CONFIG,
  });
  assert.equal(renewalYearly999.commissionType, 'renewal');
  assert.equal(renewalYearly999.commissionPercentApplied, 50);
  assert.equal(renewalYearly999.commissionAmount, 499.5);

  assert.equal(computeCommissionAmount(99, 60, { isRenewal: true }), 49.5);
  assert.equal(computeCommissionAmount(999, 60, { isRenewal: true }), 499.5);
  assert.equal(computeCommissionAmount(1069, 60, { isRenewal: true }), 534.5);

  // Backing out 18% GST from GST-inclusive totals yields exact net ex-GST base for both tiers
  assert.equal(computeNetExGstSoftwareRevenue(116.82, { includesGst: true, gstPercent: 18 }), 99);
  assert.equal(computeCommissionAmount(116.82, 60, { includesGst: true, gstPercent: 18 }), 59.4);
  assert.equal(
    computeCommissionAmount(116.82, 60, { includesGst: true, gstPercent: 18, isRenewal: true }),
    49.5,
  );
  assert.equal(computeCommissionAmount(1178.82, 60, { includesGst: true, gstPercent: 18 }), 599.4);
  assert.equal(
    computeCommissionAmount(1178.82, 60, { includesGst: true, gstPercent: 18, isRenewal: true }),
    499.5,
  );

  // Bundled hardware kit revenue is strictly excluded from reseller commission on both tiers
  assert.equal(computeNetExGstSoftwareRevenue(2599, { hardwareAmount: 2500 }), 99);
  assert.equal(computeCommissionAmount(2599, 60, { hardwareAmount: 2500 }), 59.4);
  assert.equal(computeCommissionAmount(2599, 60, { hardwareAmount: 2500, isRenewal: true }), 49.5);
  assert.equal(computeCommissionAmount(2500, 60, { hardwareAmount: 2500 }), 0);

  // Recalculates correctly if Super Admin updates pricing/discount/commission
  assert.equal(computeYearlyPrice(199, 20), 1910);
  assert.equal(computeCommissionAmount(199, 25), 49.75);
});

test('hasPriorApprovedPayment distinguishes first payment from renewals per retailer', () => {
  const history = [
    { id: 'p1', retailerUid: 'ret-1', status: 'rejected' as const },
    { id: 'p2', retailerUid: 'ret-1', status: 'pending' as const },
    { id: 'p3', retailerUid: 'ret-2', status: 'approved' as const },
  ];
  assert.equal(hasPriorApprovedPayment(history, 'ret-1', 'p2'), false);
  assert.equal(hasPriorApprovedPayment(history, 'ret-2', 'p3'), false);
  assert.equal(hasPriorApprovedPayment(history, 'ret-2', 'p4'), true);

  // Empty / missing config falls back to 60% first sale and 50% renewal
  const emptyMerged = mergeSubscriptionConfig({});
  assert.equal(emptyMerged.resellerCommissionPercent, 60);
  assert.equal(emptyMerged.resellerRenewalCommissionPercent, 50);

  // Legacy single-tier doc with old 30% default (and no resellerRenewalCommissionPercent) upgrades to 60% / 50%
  const legacy30 = mergeSubscriptionConfig({
    monthlyPrice: 99,
    resellerCommissionPercent: 30,
  });
  assert.equal(legacy30.resellerCommissionPercent, 60);
  assert.equal(legacy30.resellerRenewalCommissionPercent, 50);

  // Explicit 2-tier admin config (with resellerRenewalCommissionPercent present) is honored verbatim
  const explicit2Tier = mergeSubscriptionConfig({
    resellerCommissionPercent: 30,
    resellerRenewalCommissionPercent: 25,
  });
  assert.equal(explicit2Tier.resellerCommissionPercent, 30);
  assert.equal(explicit2Tier.resellerRenewalCommissionPercent, 25);

  // Config with 60% and no renewal field safely defaults renewal to 50%
  const merged = mergeSubscriptionConfig({ resellerCommissionPercent: 60 });
  assert.equal(merged.resellerCommissionPercent, 60);
  assert.equal(merged.resellerRenewalCommissionPercent, 50);
  assert.equal(
    validateSubscriptionConfig({ ...DEFAULT_SUBSCRIPTION_CONFIG, resellerRenewalCommissionPercent: 95 }).ok,
    false,
  );
});

test('computeEarningsEstimate returns accurate 60% first-sale and 50% renewal totals', () => {
  const monthly = computeEarningsEstimate(10, 'monthly', DEFAULT_SUBSCRIPTION_CONFIG);
  assert.equal(monthly.commissionPercent, 60);
  assert.equal(monthly.commissionPerRetailer, 59.4);
  assert.equal(monthly.monthlyEarnings, 594);
  assert.equal(monthly.annualEarnings, 7128);
  assert.equal(monthly.renewalCommissionPercent, 50);
  assert.equal(monthly.renewalCommissionPerRetailer, 49.5);
  assert.equal(monthly.renewalMonthlyEarnings, 495);
  assert.equal(monthly.renewalAnnualEarnings, 5940);

  const yearly = computeEarningsEstimate(10, 'yearly', DEFAULT_SUBSCRIPTION_CONFIG);
  assert.equal(yearly.commissionPercent, 60);
  assert.equal(yearly.commissionPerRetailer, 641.4);
  assert.equal(yearly.monthlyEarnings, 6414);
  assert.equal(yearly.annualEarnings, 76968);
  assert.equal(yearly.renewalCommissionPercent, 50);
  assert.equal(yearly.renewalCommissionPerRetailer, 534.5);
  assert.equal(yearly.renewalMonthlyEarnings, 5345);
  assert.equal(yearly.renewalAnnualEarnings, 64140);
});

test('getYouTubeEmbedUrl safely parses supported formats and rejects unsafe URLs', () => {
  assert.equal(
    getYouTubeEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
  );
  assert.equal(
    getYouTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ?t=12'),
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
  );
  assert.equal(
    getYouTubeEmbedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'),
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
  );
  assert.equal(
    getYouTubeEmbedUrl('https://www.youtube.com/embed/dQw4w9WgXcQ'),
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
  );
  assert.equal(getYouTubeEmbedUrl('javascript:alert(1)'), null);
  assert.equal(getYouTubeEmbedUrl('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(getYouTubeEmbedUrl('https://youtube.com/watch?v=short'), null);
  assert.equal(getYouTubeEmbedUrl(''), null);
});

test('UPI URI, UPI ID, UTR, and referral code helpers validate cleanly', () => {
  assert.equal(isValidUpiId('quickbill@okaxis'), true);
  assert.equal(isValidUpiId('invalid-upi'), false);
  assert.equal(isValidUtrNumber('412345678901'), true);
  assert.equal(isValidUtrNumber('12'), false);
  assert.equal(generateReferralCode('Rahul Verma', 'abc123xyz'), 'QB-RAHULVXYZ');

  const uri = buildUpiPaymentUri({
    upiId: 'merchant@ybl',
    payeeName: 'QuickBill POS',
    amount: 1069,
    note: 'QuickBill-yearly',
  });
  assert.ok(uri.startsWith('upi://pay?'));
  assert.ok(uri.includes('pa=merchant%40ybl'));
  assert.ok(uri.includes('am=1069.00'));
  assert.ok(uri.includes('cu=INR'));
});

test('effective subscription state respects paywall, trial, pending payment, and expiry extensions', () => {
  const now = Date.UTC(2026, 5, 1);
  const dayMs = 24 * 60 * 60 * 1000;

  // Inactive with paywall ON -> blocked
  const inactive = computeEffectiveSubscriptionState(
    { role: 'retailer', subscriptionStatus: 'inactive', createdAtMs: now - 10 * dayMs },
    { enforcePaywall: true, freeTrialDays: 0 },
    false,
    now,
  );
  assert.equal(inactive.hasAccess, false);
  assert.equal(inactive.status, 'inactive');

  // Pending verification with paywall OFF -> allowed
  const pendingOpen = computeEffectiveSubscriptionState(
    { role: 'retailer', subscriptionStatus: 'inactive', createdAtMs: now - 10 * dayMs },
    { enforcePaywall: false, freeTrialDays: 0 },
    true,
    now,
  );
  assert.equal(pendingOpen.hasAccess, true);
  assert.equal(pendingOpen.status, 'pending_verification');

  // Trial active -> allowed
  const trial = computeEffectiveSubscriptionState(
    { role: 'retailer', subscriptionStatus: 'inactive', createdAtMs: now - 2 * dayMs },
    { enforcePaywall: true, freeTrialDays: 7 },
    false,
    now,
  );
  assert.equal(trial.hasAccess, true);
  assert.equal(trial.isTrialActive, true);
  assert.equal(trial.trialDaysRemaining, 5);

  // Extending active expiry stacks on existing expiry
  const futureExpiry = now + 10 * dayMs;
  assert.equal(computeExtendedExpiryMs(futureExpiry, 'monthly', now), futureExpiry + 30 * dayMs);
  assert.equal(computeExtendedExpiryMs(now - 5 * dayMs, 'yearly', now), now + 365 * dayMs);
});

test('validateSubscriptionConfig rejects invalid UPI IDs and non-YouTube URLs', () => {
  assert.equal(validateSubscriptionConfig(DEFAULT_SUBSCRIPTION_CONFIG).ok, true);
  assert.equal(
    validateSubscriptionConfig({ ...DEFAULT_SUBSCRIPTION_CONFIG, companyUpiId: 'badupi' }).ok,
    false,
  );
  assert.equal(
    validateSubscriptionConfig({
      ...DEFAULT_SUBSCRIPTION_CONFIG,
      retailerTrainingVideoUrl: 'https://vimeo.com/12345',
    }).ok,
    false,
  );
});

test('buildCommissionDocId produces deterministic sanitized IDs per payment', () => {
  assert.equal(buildCommissionDocId('pay_123-ABC'), 'comm_pay_123-ABC');
  assert.equal(buildCommissionDocId('  pay/123?x=1  '), 'comm_pay123x1');
  assert.equal(buildCommissionDocId('pay_999'), buildCommissionDocId('pay_999'));
});

test('computeResellerPayoutTotals calculates Total Earned, Total Paid, and Balance Left accurately', () => {
  const entries: ResellerCommission[] = [
    {
      id: 'c1',
      resellerUid: 'res-1',
      resellerCode: 'QB-RAHUL01',
      resellerName: 'Rahul Verma',
      resellerUpiId: 'rahul@okaxis',
      retailerUid: 'ret-1',
      shopName: 'Sharma Kirana',
      retailerShopName: 'Sharma Kirana',
      paymentId: 'p1',
      planType: 'monthly',
      retailAmountPaid: 99,
      netSubscriptionAmount: 99,
      commissionType: 'first_sale',
      commissionPercent: 60,
      commissionPercentApplied: 60,
      commissionAmount: 59.4,
      payoutStatus: 'paid',
      payoutUtr: '412345678901',
      paidAtMs: Date.UTC(2026, 4, 15),
      createdAtMs: Date.UTC(2026, 4, 10),
    },
    {
      id: 'c2',
      resellerUid: 'res-1',
      resellerCode: 'QB-RAHUL01',
      resellerName: 'Rahul Verma',
      resellerUpiId: 'rahul@okaxis',
      retailerUid: 'ret-1',
      shopName: 'Sharma Kirana',
      retailerShopName: 'Sharma Kirana',
      paymentId: 'p2',
      planType: 'monthly',
      retailAmountPaid: 99,
      netSubscriptionAmount: 99,
      commissionType: 'renewal',
      commissionPercent: 50,
      commissionPercentApplied: 50,
      commissionAmount: 49.5,
      payoutStatus: 'pending',
      createdAtMs: Date.UTC(2026, 5, 10),
    },
    {
      id: 'c3',
      resellerUid: 'res-1',
      resellerCode: 'QB-RAHUL01',
      resellerName: 'Rahul Verma',
      resellerUpiId: 'rahul@okaxis',
      retailerUid: 'ret-2',
      shopName: 'Gupta Mart',
      retailerShopName: 'Gupta Mart',
      paymentId: 'p3',
      planType: 'yearly',
      retailAmountPaid: 999,
      netSubscriptionAmount: 999,
      commissionType: 'first_sale',
      commissionPercent: 60,
      commissionPercentApplied: 60,
      commissionAmount: 599.4,
      payoutStatus: 'pending',
      createdAtMs: Date.UTC(2026, 5, 12),
    },
  ];

  const totals = computeResellerPayoutTotals(entries);
  assert.equal(totals.firstSaleEarned, 658.8);
  assert.equal(totals.firstSaleCount, 2);
  assert.equal(totals.renewalEarned, 49.5);
  assert.equal(totals.renewalCount, 1);
  assert.equal(totals.totalEarned, 708.3);
  assert.equal(totals.totalPaid, 59.4);
  assert.equal(totals.balanceLeft, 648.9);
  assert.equal(totals.paidCount, 1);
  assert.equal(totals.pendingCount, 2);
});

test('buildResellerPayoutSummaries aggregates active paid retailers, balances, and filters cleanly', () => {
  const now = Date.UTC(2026, 5, 20);
  const dayMs = 24 * 60 * 60 * 1000;

  const resellers: UserProfile[] = [
    {
      uid: 'res-1',
      email: 'rahul@example.com',
      role: 'reseller',
      shopName: 'Rahul Partner',
      fullName: 'Rahul Verma',
      referralCode: 'QB-RAHUL01',
      upiId: 'rahul@okaxis',
      resellerStatus: 'active',
      createdAtMs: now - 60 * dayMs,
      updatedAtMs: now - 60 * dayMs,
    },
    {
      uid: 'res-2',
      email: 'anita@example.com',
      role: 'reseller',
      shopName: 'Anita Partner',
      fullName: 'Anita Sharma',
      referralCode: 'QB-ANITA02',
      upiId: 'anita@ybl',
      resellerStatus: 'active',
      createdAtMs: now - 40 * dayMs,
      updatedAtMs: now - 40 * dayMs,
    },
  ];

  const retailers: UserProfile[] = [
    {
      uid: 'ret-1',
      email: 's1@shop.com',
      role: 'retailer',
      shopName: 'Active Shop',
      referredByResellerUid: 'res-1',
      subscriptionStatus: 'active',
      subscriptionExpiresAtMs: now + 20 * dayMs,
      createdAtMs: now - 10 * dayMs,
      updatedAtMs: now - 10 * dayMs,
    },
    {
      uid: 'ret-2',
      email: 's2@shop.com',
      role: 'retailer',
      shopName: 'Expired Shop',
      referredByResellerUid: 'res-1',
      subscriptionStatus: 'active',
      subscriptionExpiresAtMs: now - 2 * dayMs,
      createdAtMs: now - 40 * dayMs,
      updatedAtMs: now - 40 * dayMs,
    },
    {
      uid: 'ret-3',
      email: 's3@shop.com',
      role: 'retailer',
      shopName: 'Inactive Shop',
      referredByResellerUid: 'res-2',
      subscriptionStatus: 'inactive',
      createdAtMs: now - 5 * dayMs,
      updatedAtMs: now - 5 * dayMs,
    },
  ];

  const commissions: ResellerCommission[] = [
    {
      id: 'comm_p1',
      resellerUid: 'res-1',
      resellerName: 'Rahul Verma',
      resellerUpiId: 'rahul@okaxis',
      retailerUid: 'ret-1',
      shopName: 'Active Shop',
      paymentId: 'p1',
      planType: 'yearly',
      retailAmountPaid: 999,
      commissionType: 'first_sale',
      commissionPercent: 60,
      commissionPercentApplied: 60,
      commissionAmount: 599.4,
      payoutStatus: 'pending',
      createdAtMs: now - 2 * dayMs,
    },
    {
      id: 'comm_p2',
      resellerUid: 'res-2',
      resellerName: 'Anita Sharma',
      resellerUpiId: 'anita@ybl',
      retailerUid: 'ret-3',
      shopName: 'Inactive Shop',
      paymentId: 'p2',
      planType: 'monthly',
      retailAmountPaid: 99,
      commissionType: 'first_sale',
      commissionPercent: 60,
      commissionPercentApplied: 60,
      commissionAmount: 59.4,
      payoutStatus: 'paid',
      payoutUtr: '512345678901',
      paidAtMs: now - dayMs,
      createdAtMs: now - 5 * dayMs,
    },
  ];

  const summaries = buildResellerPayoutSummaries(resellers, retailers, commissions, now);
  assert.equal(summaries.length, 2);
  // Sorted by highest balanceLeft first -> Rahul first
  assert.equal(summaries[0].resellerUid, 'res-1');
  assert.equal(summaries[0].totalRetailers, 2);
  assert.equal(summaries[0].activePaidRetailers, 1);
  assert.equal(summaries[0].totalEarned, 599.4);
  assert.equal(summaries[0].totalPaid, 0);
  assert.equal(summaries[0].balanceLeft, 599.4);
  assert.equal(summaries[0].pendingCommissions.length, 1);

  assert.equal(summaries[1].resellerUid, 'res-2');
  assert.equal(summaries[1].activePaidRetailers, 0);
  assert.equal(summaries[1].totalPaid, 59.4);
  assert.equal(summaries[1].balanceLeft, 0);

  assert.equal(filterResellerSummariesByPayoutStatus(summaries, 'pending').length, 1);
  assert.equal(filterResellerSummariesByPayoutStatus(summaries, 'paid').length, 1);
  assert.equal(filterCommissionsByPayoutStatus(commissions, 'pending').length, 1);
  assert.equal(filterCommissionsByPayoutStatus(commissions, 'paid').length, 1);
});

test('buildResellerPayoutsCsv formats accounting columns and neutralizes formula injection', () => {
  const commissions: ResellerCommission[] = [
    {
      id: 'comm_p1',
      resellerUid: 'res-1',
      resellerCode: 'QB-RAHUL01',
      resellerName: 'Rahul Verma',
      resellerUpiId: 'rahul@okaxis',
      retailerUid: 'ret-1',
      shopName: '=SUM(A1:A2), Mart',
      retailerShopName: '=SUM(A1:A2), Mart',
      paymentId: 'p1',
      planType: 'yearly',
      retailAmountPaid: 999,
      netSubscriptionAmount: 999,
      commissionType: 'renewal',
      commissionPercent: 50,
      commissionPercentApplied: 50,
      commissionAmount: 499.5,
      payoutStatus: 'paid',
      payoutUtr: '412345678901',
      payoutNote: '+Batch May',
      paidAtMs: Date.UTC(2026, 4, 20, 10, 0, 0),
      createdAtMs: Date.UTC(2026, 4, 18, 9, 0, 0),
    },
  ];

  const csv = buildResellerPayoutsCsv(commissions);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('Commission Amount (INR)'));
  assert.ok(lines[0].includes('Payout UTR'));
  assert.ok(lines[1].includes('"\'=SUM(A1:A2), Mart"'));
  assert.ok(lines[1].includes('Renewal,50,999.00,499.50,Paid'));
  assert.ok(lines[1].includes('412345678901'));
  assert.ok(lines[1].includes("'+Batch May"));
});
