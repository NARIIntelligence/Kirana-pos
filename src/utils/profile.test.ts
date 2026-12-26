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
