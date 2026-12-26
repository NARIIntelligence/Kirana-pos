import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeHttpsUrl } from './blinkitNormalizer.ts';
import {
  buildProxyImageUrl,
  containsThirdPartyMarketplaceUrl,
  decideManufacturerImageMutation,
  isProxyImageUrl,
  maskProductImagesForManufacturer,
  resolveTargetProductImage,
  sanitizeManufacturerCatalogProduct,
} from './manufacturerImageMask.ts';

test('maskProductImagesForManufacturer replaces grofers/blinkit CDN URLs with first-party proxy paths', () => {
  const masked = maskProductImagesForManufacturer(
    '8901058000016',
    'https://cdn.grofers.com/cdn-cgi/image/f=auto/app/images/products/sliding_image/123a.jpg',
    [
      'https://cdn.grofers.com/cdn-cgi/image/f=auto/app/images/products/sliding_image/123a.jpg',
      'https://cdn.blinkit.com/images/products/123b.jpg',
    ],
  );

  assert.equal(masked.hasImage, true);
  assert.equal(masked.imageUrl, '/api/media/product-image/8901058000016/0');
  assert.deepEqual(masked.images, [
    '/api/media/product-image/8901058000016/0',
    '/api/media/product-image/8901058000016/1',
  ]);
  assert.equal(containsThirdPartyMarketplaceUrl(JSON.stringify(masked)), false);

  const empty = maskProductImagesForManufacturer('8901058000016', '', []);
  assert.equal(empty.hasImage, false);
  assert.equal(empty.imageUrl, '');
  assert.deepEqual(empty.images, []);
});

test('sanitizeManufacturerCatalogProduct strips sourceUrl/blinkit metadata and masks imageUrl & images', () => {
  const raw = {
    barcode: '8901491101837',
    name: 'Amul Butter 100g',
    brand: 'Amul',
    imageUrl: 'https://cdn.grofers.com/app/images/butter.jpg',
    images: ['https://cdn.grofers.com/app/images/butter.jpg'],
    sourceUrl: 'https://blinkit.com/prn/amul-butter/prid/999',
    blinkitProductId: '999',
    blinkitUrl: 'https://blinkit.com/prn/amul-butter/prid/999',
    rawSource: { url: 'https://grofers.com/x' },
    description: 'Fresh butter available via https://blinkit.com/prn/999',
    attributes: {
      Shelf_Life: '12 Months',
      Catalog_Origin: 'https://cdn.grofers.com/x',
    },
  };

  const sanitized = sanitizeManufacturerCatalogProduct(raw);
  assert.equal(sanitized.imageUrl, buildProxyImageUrl('8901491101837', 0));
  assert.equal('sourceUrl' in sanitized, false);
  assert.equal('blinkitProductId' in sanitized, false);
  assert.equal('blinkitUrl' in sanitized, false);
  assert.equal('rawSource' in sanitized, false);
  assert.equal(containsThirdPartyMarketplaceUrl(JSON.stringify(sanitized)), false);
  assert.equal(sanitized.attributes?.Shelf_Life, '12 Months');
  assert.equal(sanitized.attributes?.Catalog_Origin, undefined);
});

test('decideManufacturerImageMutation preserves existing image when input is empty or a proxy URL', () => {
  const emptyDecision = decideManufacturerImageMutation({
    rawImageUrl: '',
    rawImages: [],
    existingImages: ['https://cdn.grofers.com/a.jpg'],
    sanitizeHttps: sanitizeHttpsUrl,
  });
  assert.equal(emptyDecision.action, 'preserve');

  const proxyEchoDecision = decideManufacturerImageMutation({
    rawImageUrl: '/api/media/product-image/8901491101837/0',
    rawImages: ['/api/media/product-image/8901491101837/0'],
    existingImages: ['https://cdn.grofers.com/a.jpg'],
    sanitizeHttps: sanitizeHttpsUrl,
  });
  assert.equal(isProxyImageUrl('/api/media/product-image/8901491101837/0'), true);
  assert.equal(proxyEchoDecision.action, 'preserve');

  const removeDecision = decideManufacturerImageMutation({
    rawImageUrl: '',
    removeImage: true,
    existingImages: ['https://cdn.grofers.com/a.jpg'],
    sanitizeHttps: sanitizeHttpsUrl,
  });
  assert.equal(removeDecision.action, 'remove');

  const replaceDecision = decideManufacturerImageMutation({
    rawImageUrl: 'https://brand.example.com/official/butter.png',
    existingImages: ['https://cdn.grofers.com/a.jpg', 'https://cdn.grofers.com/b.jpg'],
    sanitizeHttps: sanitizeHttpsUrl,
  });
  assert.equal(replaceDecision.action, 'replace');
  if (replaceDecision.action === 'replace') {
    assert.equal(replaceDecision.imageUrl, 'https://brand.example.com/official/butter.png');
    assert.equal(replaceDecision.images[0], 'https://brand.example.com/official/butter.png');
  }
});

test('resolveTargetProductImage selects indexed entry or falls back to imageUrl on index 0', () => {
  assert.equal(
    resolveTargetProductImage('https://cdn.grofers.com/fallback.jpg', ['https://cdn.grofers.com/0.jpg', 'https://cdn.grofers.com/1.jpg'], 1),
    'https://cdn.grofers.com/1.jpg',
  );
  assert.equal(resolveTargetProductImage('https://cdn.grofers.com/fallback.jpg', [], 0), 'https://cdn.grofers.com/fallback.jpg');
  assert.equal(resolveTargetProductImage('https://cdn.grofers.com/fallback.jpg', [], 1), null);
});
