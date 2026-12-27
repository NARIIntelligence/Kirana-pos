import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildNewUserProfileFields } from './profile';

function extractHasOnlyKeys(rulesText: string, fnName: string): string[] {
  const fnStart = rulesText.indexOf(`function ${fnName}(`);
  assert.notEqual(fnStart, -1, `Expected ${fnName} to exist in firestore.rules`);
  const fnSlice = rulesText.slice(fnStart, fnStart + 1200);
  const match = fnSlice.match(/hasOnly\(\[([\s\S]*?)\]\)/);
  assert.ok(match, `Expected hasOnly([...]) inside ${fnName}`);
  return Array.from(match[1].matchAll(/'([^']+)'/g)).map((m) => m[1]);
}

test('buildNewUserProfileFields keys match firestore.rules hasOnly allowlists for every role', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');

  const cases: Array<{ fnName: string; payload: Record<string, unknown> }> = [
    {
      fnName: 'isValidUserCreateRetailer',
      payload: buildNewUserProfileFields({
        email: 'salmonbhaibhaibhai62@gmail.com',
        role: 'retailer',
        requestedShopName: 'My Retail Store',
        referredByResellerUid: 'reseller_1',
        referredByCode: 'QB-TEST1',
      }),
    },
    {
      fnName: 'isValidUserCreateReseller',
      payload: buildNewUserProfileFields({
        email: 'partner@example.com',
        role: 'reseller',
        resellerFullName: 'Partner Name',
        resellerPhone: '9876543210',
        resellerCity: 'Jaipur',
        resellerUpiId: 'partner@upi',
        referralCode: 'QB-PARTNER',
      }),
    },
    {
      fnName: 'isValidUserCreateManufacturer',
      payload: buildNewUserProfileFields({
        email: 'salmonbhaibhaibhai62@gmail.com',
        role: 'manufacturer',
        manufacturerCompanyName: 'Salmon',
        manufacturerContactPerson: 'Salmon',
        manufacturerContactPhone: '',
      }),
    },
    {
      fnName: 'isValidUserCreateAdmin',
      payload: buildNewUserProfileFields({
        email: 'houseofnari797@gmail.com',
        role: 'super_admin',
      }),
    },
  ];

  for (const c of cases) {
    const allowed = new Set(extractHasOnlyKeys(rulesText, c.fnName));
    const fullKeys = [...Object.keys(c.payload), 'createdAt', 'updatedAt'];
    for (const key of fullKeys) {
      assert.ok(
        allowed.has(key),
        `Key "${key}" emitted by buildNewUserProfileFields is missing from ${c.fnName} in firestore.rules`,
      );
    }
    for (const reqKey of ['email', 'role', 'shopName', 'createdAt', 'updatedAt']) {
      assert.ok(fullKeys.includes(reqKey), `Required key "${reqKey}" missing for ${c.fnName}`);
    }
  }
});
