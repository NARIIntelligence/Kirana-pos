import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanLocalityName,
  formatPincodeLabel,
  isValidIndiaPincode,
  normalizeDistrictPincodesPayload,
  normalizePincodeDetailPayload,
  normalizeStateDistrictsPayload,
  normalizeStatesPayload,
  slugifyGeoName,
  toGeoTitleCase,
} from './pincodeApi';

test('isValidIndiaPincode validates 6-digit Indian pincodes strictly', () => {
  assert.equal(isValidIndiaPincode('226010'), true);
  assert.equal(isValidIndiaPincode(' 400001 '), true);
  assert.equal(isValidIndiaPincode('026010'), false);
  assert.equal(isValidIndiaPincode('22601'), false);
  assert.equal(isValidIndiaPincode('abc123'), false);
});

test('toGeoTitleCase and slugifyGeoName format names cleanly', () => {
  assert.equal(toGeoTitleCase('UTTAR PRADESH'), 'Uttar Pradesh');
  assert.equal(toGeoTitleCase('ANDAMAN AND NICOBAR ISLANDS'), 'Andaman and Nicobar Islands');
  assert.equal(slugifyGeoName('Jammu & Kashmir'), 'jammu-and-kashmir');
  assert.equal(slugifyGeoName('  Lucknow  '), 'lucknow');
});

test('cleanLocalityName strips trailing postal suffixes cleanly', () => {
  assert.equal(cleanLocalityName('Vishwas Khand SO', 'Lucknow'), 'Vishwas Khand');
  assert.equal(cleanLocalityName('Gomti Nagar Extension SO Lucknow', 'Lucknow'), 'Gomti Nagar Extension');
  assert.equal(cleanLocalityName('ASTI BO', 'Lucknow'), 'Asti');
});

test('normalizeStatesPayload handles both raw arrays and wrapped objects', () => {
  const fromArray = normalizeStatesPayload([
    { name: 'UTTAR PRADESH', slug: 'uttar-pradesh', districtCount: 75, officeCount: 17000 },
    { name: 'MAHARASHTRA', slug: 'maharashtra', district_count: 36 },
  ]);
  assert.equal(fromArray.length, 2);
  assert.equal(fromArray[0].name, 'Maharashtra');
  assert.equal(fromArray[0].districtCount, 36);
  assert.equal(fromArray[1].name, 'Uttar Pradesh');

  const fromObj = normalizeStatesPayload({ states: [{ state_name: 'DELHI' }] });
  assert.equal(fromObj.length, 1);
  assert.equal(fromObj[0].slug, 'delhi');
});

test('normalizeStateDistrictsPayload extracts normalized districts', () => {
  const res = normalizeStateDistrictsPayload({
    name: 'UTTAR PRADESH',
    slug: 'uttar-pradesh',
    districts: [
      { name: 'LUCKNOW', slug: 'lucknow', officeCount: 200 },
      { name: 'AGRA', slug: 'agra', officeCount: 339 },
    ],
  });
  assert.equal(res.length, 2);
  assert.equal(res[0].name, 'Agra');
  assert.equal(res[1].stateName, 'Uttar Pradesh');
  assert.equal(res[1].stateSlug, 'uttar-pradesh');
});

test('normalizeDistrictPincodesPayload deduplicates offices by pincode', () => {
  const res = normalizeDistrictPincodesPayload({
    state: 'UTTAR PRADESH',
    district: 'LUCKNOW',
    offices: [
      { officeName: 'Vishwas Khand SO', pincode: '226010', stateName: 'UTTAR PRADESH', districtName: 'LUCKNOW' },
      { officeName: 'Gomti Nagar Extension SO Lucknow', pincode: '226010', stateName: 'UTTAR PRADESH', districtName: 'LUCKNOW' },
      { officeName: 'Nadan Mahal BO', pincode: '226003', stateName: 'UTTAR PRADESH', districtName: 'LUCKNOW' },
      { officeName: 'Invalid Office', pincode: '0000', stateName: 'UTTAR PRADESH', districtName: 'LUCKNOW' },
    ],
  });
  assert.equal(res.length, 2);
  assert.equal(res[0].pincode, '226003');
  assert.equal(res[0].locality, 'Nadan Mahal');
  assert.equal(res[1].pincode, '226010');
  assert.equal(res[1].offices.length, 2);
});

test('normalizePincodeDetailPayload parses real pincode JSON and falls back cleanly', () => {
  const detail = normalizePincodeDetailPayload('226010', {
    state: 'UTTAR PRADESH',
    district: 'LUCKNOW',
    offices: [
      { officeName: 'H C Bench SO', officeType: 'PO' },
      { officeName: 'Vishwas Khand SO', officeType: 'PO' },
    ],
  });
  assert.ok(detail);
  assert.equal(detail.state, 'Uttar Pradesh');
  assert.equal(detail.district, 'Lucknow');
  assert.equal(detail.primaryLocality, 'Vishwas Khand');
  assert.equal(formatPincodeLabel(detail), '226010 · Vishwas Khand, Lucknow');
  assert.equal(normalizePincodeDetailPayload('123', {}), null);
});
