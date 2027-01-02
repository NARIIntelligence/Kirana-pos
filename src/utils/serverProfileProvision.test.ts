import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildServerNewUserDocument,
  evaluateOneTimeReferralLinkEligibility,
  extractNormalizedReferralCode,
  extractRawReferralCodeFromBody,
  isEligibleActiveReseller,
  isVerifiedBootstrappedAdmin,
  resolveNewRetailerReferralOutcome,
  resolveServerProvisionRole,
} from './serverProfileProvision';

test('resolveServerProvisionRole blocks super_admin escalation from untrusted body', () => {
  const regularUser = {
    uid: 't6CNvZzpNtQ6yG6NeyPTXUhPs5C3',
    email: 'salmonbhaibhaibhai62@gmail.com',
    email_verified: true,
  };
  assert.equal(resolveServerProvisionRole(regularUser, 'super_admin'), 'retailer');
  assert.equal(resolveServerProvisionRole(regularUser, 'manufacturer'), 'manufacturer');
  assert.equal(resolveServerProvisionRole(regularUser, 'reseller'), 'reseller');
  assert.equal(resolveServerProvisionRole(regularUser, 'invalid_role'), 'retailer');

  // Unverified admin email must NOT get super_admin
  const unverifiedAdmin = {
    uid: 'admin_fake',
    email: 'houseofnari797@gmail.com',
    email_verified: false,
  };
  assert.equal(isVerifiedBootstrappedAdmin(unverifiedAdmin), false);
  assert.equal(resolveServerProvisionRole(unverifiedAdmin, 'super_admin'), 'retailer');

  // Verified bootstrapped admin email always gets super_admin regardless of body
  const verifiedAdmin = {
    uid: 'admin_real',
    email: 'houseofnari797@gmail.com',
    email_verified: true,
  };
  assert.equal(isVerifiedBootstrappedAdmin(verifiedAdmin), true);
  assert.equal(resolveServerProvisionRole(verifiedAdmin, 'retailer'), 'super_admin');
});

test('buildServerNewUserDocument strictly enforces manufacturer pending_approval and empty scope arrays', () => {
  const decoded = {
    uid: 't6CNvZzpNtQ6yG6NeyPTXUhPs5C3',
    email: 'salmonbhaibhaibhai62@gmail.com',
    email_verified: true,
    name: 'Salmon',
  };
  const { role, fields } = buildServerNewUserDocument(decoded, {
    role: 'manufacturer',
    manufacturerInput: {
      companyName: 'Salmon Foods',
      contactPerson: 'Salmon Khan',
      contactPhone: '9876543210',
    },
  });

  assert.equal(role, 'manufacturer');
  assert.equal(fields.email, 'salmonbhaibhaibhai62@gmail.com');
  assert.equal(fields.role, 'manufacturer');
  assert.equal(fields.shopName, 'Salmon Foods');
  assert.equal(fields.manufacturerStatus, 'pending_approval');
  assert.equal(fields.assignedCompanyName, '');
  assert.deepEqual(fields.assignedBrands, []);
  assert.deepEqual(fields.approvedKeywords, []);
  assert.deepEqual(fields.excludedKeywords, []);
  assert.equal(fields.contactPerson, 'Salmon Khan');
  assert.equal(fields.contactPhone, '9876543210');
});

test('buildServerNewUserDocument maps valid Google sign-up referralCode with referredAtMs and reseller active status', () => {
  const decoded = {
    uid: 'user_abc',
    email: 'shop@example.com',
    email_verified: true,
  };

  const nowMs = 1770000000000;
  const retailer = buildServerNewUserDocument(
    decoded,
    { role: 'retailer', requestedShopName: 'Shree Kirana', referralCode: 'qb-partner1' },
    { verifiedReferral: { resellerUid: 'res_123', code: 'QB-PARTNER1', referredAtMs: nowMs } },
  );
  assert.equal(retailer.role, 'retailer');
  assert.equal(retailer.fields.subscriptionStatus, 'inactive');
  assert.equal(retailer.fields.referredByResellerUid, 'res_123');
  assert.equal(retailer.fields.referredByCode, 'QB-PARTNER1');
  assert.equal(retailer.fields.referredAtMs, nowMs);

  const reseller = buildServerNewUserDocument(
    decoded,
    {
      role: 'reseller',
      resellerInput: {
        fullName: 'Rohan Mehta',
        phone: '9988776655',
        city: 'Pune',
        upiId: 'rohan@upi',
      },
    },
    { reservedReferralCode: 'QB-ROHAN01' },
  );
  assert.equal(reseller.role, 'reseller');
  assert.equal(reseller.fields.resellerStatus, 'active');
  assert.equal(reseller.fields.referralCode, 'QB-ROHAN01');
  assert.equal(reseller.fields.upiId, 'rohan@upi');
  assert.equal(reseller.fields.shopName, 'Partner — Rohan Mehta');
});

test('referral extraction prefers referralCode, falls back to referredByCode, and normalizes cleanly', () => {
  assert.equal(extractRawReferralCodeFromBody({ referralCode: ' qb-rahul1 ' }), 'qb-rahul1');
  assert.equal(extractRawReferralCodeFromBody({ referredByCode: 'qb-legacy2' }), 'qb-legacy2');
  assert.equal(
    extractRawReferralCodeFromBody({ referralCode: 'qb-primary', referredByCode: 'qb-legacy2' }),
    'qb-primary',
  );
  assert.equal(extractNormalizedReferralCode({ referralCode: ' qb-rahul1 ' }), 'QB-RAHUL1');
  assert.equal(extractNormalizedReferralCode({ referralCode: ' ab ' }), 'AB');
  assert.equal(extractNormalizedReferralCode({}), '');
});

test('resolveNewRetailerReferralOutcome handles valid, empty, and invalid/unmatched codes without blocking signup', () => {
  const nowMs = 1770001234567;

  // 1. Valid active reseller match -> maps attribution + referredAtMs with zero warning
  const matched = resolveNewRetailerReferralOutcome({
    rawInput: ' qb-active1 ',
    matchedReseller: { resellerUid: 'res_01', code: 'QB-ACTIVE1', resellerName: 'Active Partner' },
    nowMs,
  });
  assert.deepEqual(matched.verifiedReferral, {
    resellerUid: 'res_01',
    code: 'QB-ACTIVE1',
    referredAtMs: nowMs,
    resellerName: 'Active Partner',
  });
  assert.equal(matched.referralWarning, undefined);

  // 2. Empty code -> creates account cleanly with no attribution and no warning
  const empty = resolveNewRetailerReferralOutcome({
    rawInput: '',
    matchedReseller: null,
    nowMs,
  });
  assert.equal(empty.verifiedReferral, null);
  assert.equal(empty.referralWarning, undefined);

  // 3. Invalid/unmatched non-empty code -> never blocks account creation, returns non-blocking warning
  const unmatched = resolveNewRetailerReferralOutcome({
    rawInput: 'QB-MISSING99',
    matchedReseller: null,
    nowMs,
  });
  assert.equal(unmatched.verifiedReferral, null);
  assert.ok(
    unmatched.referralWarning && unmatched.referralWarning.includes('not recognized'),
  );

  const malformed = resolveNewRetailerReferralOutcome({
    rawInput: 'AB',
    matchedReseller: null,
    nowMs,
  });
  assert.equal(malformed.verifiedReferral, null);
  assert.ok(
    malformed.referralWarning && malformed.referralWarning.includes('not recognized'),
  );
});

test('isEligibleActiveReseller rejects self-referral, non-resellers, and suspended resellers', () => {
  assert.equal(
    isEligibleActiveReseller(
      { uid: 'res_1', role: 'reseller', resellerStatus: 'active' },
      'retailer_1',
    ),
    true,
  );
  assert.equal(
    isEligibleActiveReseller(
      { uid: 'res_1', role: 'reseller', resellerStatus: 'suspended' },
      'retailer_1',
    ),
    false,
  );
  assert.equal(
    isEligibleActiveReseller(
      { uid: 'res_1', role: 'retailer', resellerStatus: 'active' },
      'retailer_1',
    ),
    false,
  );
  // Self-referral blocked
  assert.equal(
    isEligibleActiveReseller(
      { uid: 'same_uid', role: 'reseller', resellerStatus: 'active' },
      'same_uid',
    ),
    false,
  );
});

test('evaluateOneTimeReferralLinkEligibility blocks overwriting existing partner or linking after approved subscription', () => {
  // Brand-new Google retailer without partner and 0 approved payments -> eligible
  const eligible = evaluateOneTimeReferralLinkEligibility({
    role: 'retailer',
    existingReferredByCode: '',
    existingReferredByResellerUid: '',
    approvedSubscriptionCount: 0,
    rawReferralCode: ' qb-partner9 ',
  });
  assert.equal(eligible.ok, true);
  if (eligible.ok) {
    assert.equal(eligible.cleanCode, 'QB-PARTNER9');
  }

  // Existing retailer already linked to a reseller -> strictly blocked (never overwritten)
  const alreadyLinked = evaluateOneTimeReferralLinkEligibility({
    role: 'retailer',
    existingReferredByCode: 'QB-OLD123',
    existingReferredByResellerUid: 'res_old',
    approvedSubscriptionCount: 0,
    rawReferralCode: 'QB-NEW456',
  });
  assert.equal(alreadyLinked.ok, false);
  if (!alreadyLinked.ok) {
    assert.equal(alreadyLinked.status, 409);
  }

  // Retailer with >= 1 approved paid subscription -> strictly blocked
  const alreadyPaid = evaluateOneTimeReferralLinkEligibility({
    role: 'retailer',
    existingReferredByCode: '',
    existingReferredByResellerUid: '',
    approvedSubscriptionCount: 1,
    rawReferralCode: 'QB-PARTNER9',
  });
  assert.equal(alreadyPaid.ok, false);
  if (!alreadyPaid.ok) {
    assert.equal(alreadyPaid.status, 409);
  }

  // Invalid format code -> rejected with 400
  const invalidFormat = evaluateOneTimeReferralLinkEligibility({
    role: 'retailer',
    existingReferredByCode: '',
    existingReferredByResellerUid: '',
    approvedSubscriptionCount: 0,
    rawReferralCode: 'AB',
  });
  assert.equal(invalidFormat.ok, false);
  if (!invalidFormat.ok) {
    assert.equal(invalidFormat.status, 400);
  }

  // Non-retailer account -> blocked with 403
  const resellerAccount = evaluateOneTimeReferralLinkEligibility({
    role: 'reseller',
    approvedSubscriptionCount: 0,
    rawReferralCode: 'QB-PARTNER9',
  });
  assert.equal(resellerAccount.ok, false);
  if (!resellerAccount.ok) {
    assert.equal(resellerAccount.status, 403);
  }
});

