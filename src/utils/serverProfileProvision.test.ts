import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildServerNewUserDocument,
  isVerifiedBootstrappedAdmin,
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

test('buildServerNewUserDocument enforces retailer inactive subscription and reseller active status', () => {
  const decoded = {
    uid: 'user_abc',
    email: 'shop@example.com',
    email_verified: true,
  };

  const retailer = buildServerNewUserDocument(
    decoded,
    { role: 'retailer', requestedShopName: 'Shree Kirana' },
    { verifiedReferral: { resellerUid: 'res_123', code: 'QB-PARTNER1' } },
  );
  assert.equal(retailer.role, 'retailer');
  assert.equal(retailer.fields.subscriptionStatus, 'inactive');
  assert.equal(retailer.fields.referredByResellerUid, 'res_123');
  assert.equal(retailer.fields.referredByCode, 'QB-PARTNER1');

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
