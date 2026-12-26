import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildUpiPaymentUri,
  computeCommissionAmount,
  computeEarningsEstimate,
  computeEffectiveSubscriptionState,
  computeExtendedExpiryMs,
  computeYearlyPrice,
  computeYearlySavings,
  DEFAULT_SUBSCRIPTION_CONFIG,
  generateReferralCode,
  getYouTubeEmbedUrl,
  isValidUpiId,
  isValidUtrNumber,
  validateSubscriptionConfig,
} from './subscription.ts';

test('computes yearly price, savings, and 30% reseller commission dynamically', () => {
  assert.equal(computeYearlyPrice(99, 10), 1069);
  assert.equal(computeYearlySavings(99, 10), 119);
  assert.equal(computeCommissionAmount(99, 30), 29.7);
  assert.equal(computeCommissionAmount(1069, 30), 320.7);

  // Recalculates correctly if Super Admin updates pricing/discount/commission
  assert.equal(computeYearlyPrice(199, 20), 1910);
  assert.equal(computeCommissionAmount(199, 25), 49.75);
});

test('computeEarningsEstimate returns accurate monthly and annual totals', () => {
  const monthly = computeEarningsEstimate(10, 'monthly', DEFAULT_SUBSCRIPTION_CONFIG);
  assert.equal(monthly.retailFee, 99);
  assert.equal(monthly.commissionPerRetailer, 29.7);
  assert.equal(monthly.monthlyEarnings, 297);
  assert.equal(monthly.annualEarnings, 3564);

  const yearly = computeEarningsEstimate(10, 'yearly', DEFAULT_SUBSCRIPTION_CONFIG);
  assert.equal(yearly.retailFee, 1069);
  assert.equal(yearly.commissionPerRetailer, 320.7);
  assert.equal(yearly.monthlyEarnings, 3207);
  assert.equal(yearly.annualEarnings, 38484);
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
