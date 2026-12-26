/**
 * Indian States/UTs list and deterministic pincode-prefix to state fallback mapper.
 * Zero network calls, Node 22 strip-types compatible.
 */

export const INDIAN_STATES: string[] = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu & Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Chandigarh',
  'Dadra & Nagar Haveli and Daman & Diu',
  'Andaman & Nicobar Islands',
  'Lakshadweep',
];

const THREE_DIGIT_OVERRIDES: Record<string, string> = {
  '110': 'Delhi',
  '122': 'Haryana',
  '123': 'Haryana',
  '124': 'Haryana',
  '125': 'Haryana',
  '126': 'Haryana',
  '127': 'Haryana',
  '128': 'Haryana',
  '129': 'Haryana',
  '131': 'Haryana',
  '132': 'Haryana',
  '133': 'Haryana',
  '134': 'Haryana',
  '135': 'Haryana',
  '136': 'Haryana',
  '160': 'Chandigarh',
  '194': 'Ladakh',
  '201': 'Uttar Pradesh',
  '244': 'Uttar Pradesh',
  '245': 'Uttar Pradesh',
  '246': 'Uttarakhand',
  '247': 'Uttar Pradesh',
  '248': 'Uttarakhand',
  '249': 'Uttarakhand',
  '262': 'Uttarakhand',
  '263': 'Uttarakhand',
  '396': 'Dadra & Nagar Haveli and Daman & Diu',
  '403': 'Goa',
  '490': 'Chhattisgarh',
  '491': 'Chhattisgarh',
  '492': 'Chhattisgarh',
  '493': 'Chhattisgarh',
  '494': 'Chhattisgarh',
  '495': 'Chhattisgarh',
  '496': 'Chhattisgarh',
  '497': 'Chhattisgarh',
  '500': 'Telangana',
  '501': 'Telangana',
  '502': 'Telangana',
  '503': 'Telangana',
  '504': 'Telangana',
  '505': 'Telangana',
  '506': 'Telangana',
  '507': 'Telangana',
  '508': 'Telangana',
  '509': 'Telangana',
  '605': 'Puducherry',
  '673': 'Kerala',
  '682': 'Lakshadweep',
  '737': 'Sikkim',
  '744': 'Andaman & Nicobar Islands',
  '790': 'Arunachal Pradesh',
  '791': 'Arunachal Pradesh',
  '792': 'Arunachal Pradesh',
  '793': 'Meghalaya',
  '794': 'Meghalaya',
  '795': 'Manipur',
  '796': 'Mizoram',
  '797': 'Nagaland',
  '798': 'Nagaland',
  '799': 'Tripura',
  '814': 'Jharkhand',
  '815': 'Jharkhand',
  '816': 'Jharkhand',
  '822': 'Jharkhand',
  '823': 'Bihar',
  '825': 'Jharkhand',
  '826': 'Jharkhand',
  '827': 'Jharkhand',
  '828': 'Jharkhand',
  '829': 'Jharkhand',
  '831': 'Jharkhand',
  '832': 'Jharkhand',
  '833': 'Jharkhand',
  '834': 'Jharkhand',
  '835': 'Jharkhand',
};

const TWO_DIGIT_MAP: Record<string, string> = {
  '11': 'Delhi',
  '12': 'Haryana',
  '13': 'Haryana',
  '14': 'Punjab',
  '15': 'Punjab',
  '16': 'Punjab',
  '17': 'Himachal Pradesh',
  '18': 'Jammu & Kashmir',
  '19': 'Jammu & Kashmir',
  '20': 'Uttar Pradesh',
  '21': 'Uttar Pradesh',
  '22': 'Uttar Pradesh',
  '23': 'Uttar Pradesh',
  '24': 'Uttar Pradesh',
  '25': 'Uttar Pradesh',
  '26': 'Uttar Pradesh',
  '27': 'Uttar Pradesh',
  '28': 'Uttar Pradesh',
  '30': 'Rajasthan',
  '31': 'Rajasthan',
  '32': 'Rajasthan',
  '33': 'Rajasthan',
  '34': 'Rajasthan',
  '36': 'Gujarat',
  '37': 'Gujarat',
  '38': 'Gujarat',
  '39': 'Gujarat',
  '40': 'Maharashtra',
  '41': 'Maharashtra',
  '42': 'Maharashtra',
  '43': 'Maharashtra',
  '44': 'Maharashtra',
  '45': 'Madhya Pradesh',
  '46': 'Madhya Pradesh',
  '47': 'Madhya Pradesh',
  '48': 'Madhya Pradesh',
  '49': 'Chhattisgarh',
  '50': 'Telangana',
  '51': 'Andhra Pradesh',
  '52': 'Andhra Pradesh',
  '53': 'Andhra Pradesh',
  '56': 'Karnataka',
  '57': 'Karnataka',
  '58': 'Karnataka',
  '59': 'Karnataka',
  '60': 'Tamil Nadu',
  '61': 'Tamil Nadu',
  '62': 'Tamil Nadu',
  '63': 'Tamil Nadu',
  '64': 'Tamil Nadu',
  '67': 'Kerala',
  '68': 'Kerala',
  '69': 'Kerala',
  '70': 'West Bengal',
  '71': 'West Bengal',
  '72': 'West Bengal',
  '73': 'West Bengal',
  '74': 'West Bengal',
  '75': 'Odisha',
  '76': 'Odisha',
  '77': 'Odisha',
  '78': 'Assam',
  '79': 'Assam',
  '80': 'Bihar',
  '81': 'Bihar',
  '82': 'Bihar',
  '83': 'Jharkhand',
  '84': 'Bihar',
  '85': 'Bihar',
};

export function normalizePincode(raw?: string | null): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 6) return digits;
  return '';
}

export function getStateFromPincode(rawPincode?: string | null): string {
  const clean = normalizePincode(rawPincode);
  if (!clean) return '';

  // Specific 6-digit Lakshadweep pincode check (682551–682559); other 682xxx are Kerala (Kochi)
  if (clean.startsWith('682')) {
    const num = Number(clean);
    if (num >= 682551 && num <= 682559) return 'Lakshadweep';
    return 'Kerala';
  }

  // Specific 6-digit Daman/Silvassa (396210, 396220, 396230, 396235, 396240)
  if (clean.startsWith('396')) {
    const num = Number(clean);
    if (num >= 396210 && num <= 396240) return 'Dadra & Nagar Haveli and Daman & Diu';
    return 'Gujarat';
  }

  const p3 = clean.slice(0, 3);
  if (THREE_DIGIT_OVERRIDES[p3]) return THREE_DIGIT_OVERRIDES[p3];

  const p2 = clean.slice(0, 2);
  return TWO_DIGIT_MAP[p2] || '';
}

export function resolveRetailerState(explicitState?: string | null, pincode?: string | null): string {
  const cleanState = String(explicitState ?? '').trim();
  if (cleanState) return cleanState;
  return getStateFromPincode(pincode);
}

export function parsePincodeList(raw: string): string[] {
  const parts = String(raw ?? '')
    .split(/[\s,;|\n]+/)
    .map((p) => p.replace(/\D/g, ''))
    .filter((p) => /^\d{6}$/.test(p));
  return Array.from(new Set(parts));
}
