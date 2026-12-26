import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getStateFromPincode,
  normalizePincode,
  parsePincodeList,
  resolveRetailerState,
} from './indianGeo';

test('getStateFromPincode maps major Indian metro and regional pincodes accurately', () => {
  assert.equal(getStateFromPincode('226001'), 'Uttar Pradesh');
  assert.equal(getStateFromPincode('400001'), 'Maharashtra');
  assert.equal(getStateFromPincode('560001'), 'Karnataka');
  assert.equal(getStateFromPincode('110001'), 'Delhi');
  assert.equal(getStateFromPincode('500001'), 'Telangana');
  assert.equal(getStateFromPincode('682001'), 'Kerala');
  assert.equal(getStateFromPincode('682555'), 'Lakshadweep');
  assert.equal(getStateFromPincode('396210'), 'Dadra & Nagar Haveli and Daman & Diu');
  assert.equal(getStateFromPincode('396001'), 'Gujarat');
  assert.equal(getStateFromPincode('160017'), 'Chandigarh');
  assert.equal(getStateFromPincode('834001'), 'Jharkhand');
  assert.equal(getStateFromPincode('800001'), 'Bihar');
});

test('getStateFromPincode returns empty string for invalid pincodes', () => {
  assert.equal(getStateFromPincode(''), '');
  assert.equal(getStateFromPincode('2260'), '');
  assert.equal(getStateFromPincode('abcdef'), '');
  assert.equal(normalizePincode(' 226010 '), '226010');
  assert.equal(normalizePincode('12345'), '');
});

test('resolveRetailerState prefers explicit state and falls back to pincode', () => {
  assert.equal(resolveRetailerState('Gujarat', '226001'), 'Gujarat');
  assert.equal(resolveRetailerState('', '226001'), 'Uttar Pradesh');
  assert.equal(resolveRetailerState('  ', '400050'), 'Maharashtra');
});

test('parsePincodeList extracts unique valid 6-digit pincodes', () => {
  assert.deepEqual(parsePincodeList('226001, 226010; 226001 400001\n12345'), [
    '226001',
    '226010',
    '400001',
  ]);
});
