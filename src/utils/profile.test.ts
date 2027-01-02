import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManufacturerInquiry, validateRetailerProfile } from './profile';

test('validateRetailerProfile accepts valid shop details and normalizes phone/GSTIN', () => {
  const res = validateRetailerProfile({
    shopName: '  Lakshmi Kirana & Cosmetics  ',
    ownerName: 'Ramesh Gupta',
    phone: '+91 98765-43210',
    shopCategory: 'Kirana / Grocery',
    address: '14 MG Road, Near Bus Stand',
    city: 'Jaipur',
    pincode: '302001',
    gstin: '08abcde1234f1z5',
    receiptFooter: 'Visit again soon!',
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.shopName, 'Lakshmi Kirana & Cosmetics');
    assert.equal(res.data.phone, '9876543210');
    assert.equal(res.data.gstin, '08ABCDE1234F1Z5');
    assert.equal(res.data.pincode, '302001');
    assert.equal(res.data.state, 'Rajasthan');
  }

  const explicitState = validateRetailerProfile({
    shopName: 'Coastal Mart',
    ownerName: '',
    phone: '',
    shopCategory: '',
    address: '',
    state: 'Kerala',
    city: 'Kochi',
    pincode: '682001',
    gstin: '',
    receiptFooter: '',
  });
  assert.equal(explicitState.ok, true);
  if (explicitState.ok) {
    assert.equal(explicitState.data.state, 'Kerala');
  }
});

test('validateRetailerProfile rejects invalid phone, pincode, GSTIN, or empty shopName', () => {
  assert.equal(
    validateRetailerProfile({
      shopName: '   ',
      ownerName: '',
      phone: '',
      shopCategory: '',
      address: '',
      city: '',
      pincode: '',
      gstin: '',
      receiptFooter: '',
    }).ok,
    false,
  );

  assert.equal(
    validateRetailerProfile({
      shopName: 'Test Store',
      ownerName: '',
      phone: '12345',
      shopCategory: '',
      address: '',
      city: '',
      pincode: '',
      gstin: '',
      receiptFooter: '',
    }).ok,
    false,
  );

  assert.equal(
    validateRetailerProfile({
      shopName: 'Test Store',
      ownerName: '',
      phone: '',
      shopCategory: '',
      address: '',
      city: '',
      pincode: '3020',
      gstin: '',
      receiptFooter: '',
    }).ok,
    false,
  );

  assert.equal(
    validateRetailerProfile({
      shopName: 'Test Store',
      ownerName: '',
      phone: '',
      shopCategory: '',
      address: '',
      city: '',
      pincode: '',
      gstin: 'INVALIDGST',
      receiptFooter: '',
    }).ok,
    false,
  );
});

test('validateManufacturerInquiry validates required brand, contact, phone, and optional email', () => {
  const valid = validateManufacturerInquiry({
    brandName: 'Himalaya Herbals',
    contactName: 'Anita Verma',
    phone: '+91 98111 22334',
    email: 'anita@brand.co.in',
    category: 'Cosmetics & Personal Care',
    skuCount: '120',
    notes: 'Ready to send Excel sheet',
  });
  assert.equal(valid.ok, true);

  const missingBrand = validateManufacturerInquiry({
    brandName: '',
    contactName: 'Anita',
    phone: '9811122334',
    email: '',
    category: '',
    skuCount: '',
    notes: '',
  });
  assert.equal(missingBrand.ok, false);

  const badEmail = validateManufacturerInquiry({
    brandName: 'BrandX',
    contactName: 'Anita',
    phone: '9811122334',
    email: 'not-an-email',
    category: '',
    skuCount: '',
    notes: '',
  });
  assert.equal(badEmail.ok, false);
});

test('buildNewUserProfileFields produces Firestore-rules-compliant payloads for all 4 roles', async () => {
  const { buildNewUserProfileFields } = await import('./profile');

  // Retailer with whitespace-only shopName falls back cleanly to non-empty default
  const retailer = buildNewUserProfileFields({
    email: '  salmonbhaibhaibhai62@gmail.com  ',
    role: 'retailer',
    requestedShopName: '    ',
    referredByResellerUid: 'reseller_123',
    referredByCode: ' qb-test99 ',
    referredAtMs: 1770000000123,
  });
  assert.equal(retailer.email, 'salmonbhaibhaibhai62@gmail.com');
  assert.equal(retailer.role, 'retailer');
  assert.equal(retailer.shopName, 'My Retail Store');
  assert.equal(retailer.subscriptionStatus, 'inactive');
  assert.equal(retailer.referredByResellerUid, 'reseller_123');
  assert.equal(retailer.referredByCode, 'QB-TEST99');
  assert.equal(retailer.referredAtMs, 1770000000123);
  assert.equal('manufacturerStatus' in retailer, false);
  assert.equal('resellerStatus' in retailer, false);

  // Retailer ignores invalid/empty referral pair
  const retailerBadRef = buildNewUserProfileFields({
    email: 'shop@example.com',
    role: 'retailer',
    requestedShopName: 'Demo Mart',
    referredByResellerUid: '   ',
    referredByCode: 'AB',
  });
  assert.equal('referredByResellerUid' in retailerBadRef, false);
  assert.equal('referredByCode' in retailerBadRef, false);

  // Manufacturer starts strictly in pending_approval with empty scope arrays
  const manufacturer = buildNewUserProfileFields({
    email: 'brand@example.com',
    role: 'manufacturer',
    manufacturerCompanyName: '   ',
    manufacturerContactPerson: 'Raj',
    manufacturerContactPhone: '9876543210',
  });
  assert.equal(manufacturer.role, 'manufacturer');
  assert.equal(manufacturer.shopName, 'Manufacturer Account');
  assert.equal(manufacturer.manufacturerStatus, 'pending_approval');
  assert.equal(manufacturer.assignedCompanyName, '');
  assert.deepEqual(manufacturer.assignedBrands, []);
  assert.equal('approvedKeywords' in manufacturer, false);
  assert.equal('excludedKeywords' in manufacturer, false);
  assert.equal('subscriptionStatus' in manufacturer, false);

  // Reseller gets Partner shopName and active status without subscription fields
  const reseller = buildNewUserProfileFields({
    email: 'partner@example.com',
    role: 'reseller',
    resellerFullName: 'Aman Verma',
    referralCode: 'qb-aman01',
  });
  assert.equal(reseller.role, 'reseller');
  assert.equal(reseller.shopName, 'Partner — Aman Verma');
  assert.equal(reseller.resellerStatus, 'active');
  assert.equal(reseller.referralCode, 'QB-AMAN01');
  assert.equal('subscriptionStatus' in reseller, false);

  // Super Admin has minimal non-empty payload
  const admin = buildNewUserProfileFields({
    email: 'houseofnari797@gmail.com',
    role: 'super_admin',
  });
  assert.equal(admin.role, 'super_admin');
  assert.equal(admin.shopName, 'Catalog Administration');
});

