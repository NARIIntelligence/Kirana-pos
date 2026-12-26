import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractShelfLifeAndAttributes,
  isSafeExternalHttpsUrl,
  normalizeBlinkitProductDetail,
  normalizeBlinkitSearchResponse,
} from './blinkitNormalizer.ts';

test('blocks non-HTTPS and local/private SSRF URLs', () => {
  assert.equal(isSafeExternalHttpsUrl('https://cdn.grofers.com/img/test.jpg'), true);
  assert.equal(isSafeExternalHttpsUrl('http://cdn.grofers.com/img/test.jpg'), false);
  assert.equal(isSafeExternalHttpsUrl('https://localhost/test.png'), false);
  assert.equal(isSafeExternalHttpsUrl('https://127.0.0.1/test.png'), false);
  assert.equal(isSafeExternalHttpsUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeExternalHttpsUrl('https://192.168.1.10/img.png'), false);
  assert.equal(isSafeExternalHttpsUrl('javascript:alert(1)'), false);
});

test('normalizes DataBlue search payload consistently', () => {
  const result = normalizeBlinkitSearchResponse({
    has_more: true,
    page: 1,
    city: 'Bengaluru',
    requested_location: 'blr_koramangala',
    items: [
      {
        product_id: '481234',
        variant_id: '9001',
        title: 'Amul Taaza Toned Milk 500 ml',
        brand: 'Amul',
        mrp: 28,
        price: 27,
        quantity: '500 ml',
        in_stock: true,
        url: 'https://blinkit.com/prn/amul-taaza/prid/481234',
        image_url: 'https://cdn.grofers.com/amul.jpg',
      },
    ],
  });

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].product_id, '481234');
  assert.equal(result.items[0].mrp, 28);
  assert.equal(result.items[0].price, 27);
  assert.equal(result.city, 'Bengaluru');
  assert.equal(result.has_more, true);
});

test('extracts shelf life and normalizes Blinkit product detail response', () => {
  const { shelfLife, attributes } = extractShelfLifeAndAttributes({
    'Shelf Life': '12 months',
    Manufacturer: 'Nestle India Ltd',
    'Country of Origin': 'India',
  });
  assert.equal(shelfLife, '12 months');
  assert.equal(attributes['Country of Origin'], 'India');

  const detail = normalizeBlinkitProductDetail(
    {
      product_id: '112233',
      title: 'Maggi 2-Minute Masala Noodles',
      brand: 'Maggi',
      unit: '70 g',
      mrp: 15,
      price: 14,
      images: [
        'https://cdn.grofers.com/front.jpg',
        'https://cdn.grofers.com/back-barcode.jpg',
      ],
      breadcrumbs: ['Instant Food', 'Noodles'],
      highlights: ['Ready in 2 minutes'],
      description: 'Classic masala instant noodles.',
      details: {
        'Shelf Life': '9 months',
        'FSSAI License': '10012011000168',
      },
    },
    {
      decodedBarcode: '8901058852424',
      barcodeImageUrl: 'https://cdn.grofers.com/back-barcode.jpg',
    },
  );

  assert.equal(detail.category, 'Instant Food');
  assert.equal(detail.sub_category, 'Noodles');
  assert.equal(detail.shelfLife, '9 months');
  assert.equal(detail.decodedBarcode, '8901058852424');
  assert.equal(detail.images.length, 2);
});
