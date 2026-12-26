import {
  FIELD_LIMITS,
  ManufacturerInquiryInput,
  RetailerProfileInput,
  SHOP_CATEGORIES,
  ShopCategory,
} from '../types/models';
import { clampText } from './format';
import { getStateFromPincode } from './indianGeo';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeIndianPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function validateRetailerProfile(
  input: RetailerProfileInput,
): { ok: true; data: RetailerProfileInput } | { ok: false; error: string } {
  const shopName = clampText(input.shopName, FIELD_LIMITS.SHOP_NAME_MAX);
  if (!shopName) {
    return { ok: false, error: 'Shop name is required.' };
  }

  const rawPhone = input.phone.trim();
  let phone = '';
  if (rawPhone) {
    const normalizedDigits = normalizeIndianPhone(rawPhone);
    if (!/^[6-9]\d{9}$/.test(normalizedDigits)) {
      return { ok: false, error: 'Phone number must be a valid 10-digit mobile number (or leave blank).' };
    }
    phone = normalizedDigits;
  }

  const rawPincode = input.pincode.trim();
  let pincode = '';
  if (rawPincode) {
    if (!/^\d{6}$/.test(rawPincode)) {
      return { ok: false, error: 'Pincode must be 6 digits (or leave blank).' };
    }
    pincode = rawPincode;
  }

  const rawGstin = input.gstin.trim().toUpperCase();
  let gstin = '';
  if (rawGstin) {
    if (rawGstin.length !== 15 || !GSTIN_REGEX.test(rawGstin)) {
      return { ok: false, error: 'GSTIN must be a valid 15-character GST number (or leave blank).' };
    }
    gstin = rawGstin;
  }

  const shopCategory: ShopCategory | '' = SHOP_CATEGORIES.includes(input.shopCategory as ShopCategory)
    ? (input.shopCategory as ShopCategory)
    : '';

  const explicitState = clampText(input.state ?? '', FIELD_LIMITS.STATE_MAX);
  const state = explicitState || (pincode ? getStateFromPincode(pincode) : '');

  return {
    ok: true,
    data: {
      shopName,
      ownerName: clampText(input.ownerName, FIELD_LIMITS.OWNER_NAME_MAX),
      phone,
      shopCategory,
      address: clampText(input.address, FIELD_LIMITS.ADDRESS_MAX),
      state,
      city: clampText(input.city, FIELD_LIMITS.CITY_MAX),
      pincode,
      gstin,
      receiptFooter: clampText(input.receiptFooter, FIELD_LIMITS.RECEIPT_FOOTER_MAX),
    },
  };
}

export function validateManufacturerInquiry(
  input: ManufacturerInquiryInput,
): { ok: true; data: ManufacturerInquiryInput } | { ok: false; error: string } {
  const brandName = clampText(input.brandName, FIELD_LIMITS.SHOP_NAME_MAX);
  if (!brandName) {
    return { ok: false, error: 'Company or brand name is required.' };
  }

  const contactName = clampText(input.contactName, FIELD_LIMITS.OWNER_NAME_MAX);
  if (!contactName) {
    return { ok: false, error: 'Contact person name is required.' };
  }

  const phone = clampText(input.phone, FIELD_LIMITS.INQUIRY_PHONE_MAX);
  const phoneDigits = phone.replace(/\D/g, '');
  if (phoneDigits.length < 7) {
    return { ok: false, error: 'Enter a valid phone or WhatsApp number.' };
  }

  const email = clampText(input.email, 254);
  if (email && !EMAIL_REGEX.test(email)) {
    return { ok: false, error: 'Enter a valid email address (or leave blank).' };
  }

  return {
    ok: true,
    data: {
      brandName,
      contactName,
      phone,
      email,
      category: clampText(input.category, FIELD_LIMITS.CATEGORY_MAX),
      skuCount: clampText(input.skuCount, FIELD_LIMITS.SKU_COUNT_MAX),
      notes: clampText(input.notes, FIELD_LIMITS.INQUIRY_NOTES_MAX),
    },
  };
}
