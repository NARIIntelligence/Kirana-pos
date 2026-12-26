import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPricingStatus, computePricingCompliance } from './pricingIntelligence.ts';

test('classifyPricingStatus detects below_mrp, at_mrp, and above_mrp with tolerance', () => {
  assert.equal(classifyPricingStatus(50, 60), 'below_mrp');
  assert.equal(classifyPricingStatus(60, 60), 'at_mrp');
  assert.equal(classifyPricingStatus(60.1, 60), 'at_mrp');
  assert.equal(classifyPricingStatus(65, 60), 'above_mrp');
});

test('computePricingCompliance computes exact discounts, overcharges, leakage, and geo dispersion', () => {
  const res = computePricingCompliance([
    {
      retailerUid: 'ret-1',
      shopName: 'Prabu Store',
      shopCategory: 'Kirana',
      state: 'Tamil Nadu',
      city: 'Chennai',
      area: 'Velachery',
      pincode: '600042',
      barcode: '8901058851234',
      productName: 'Maggi 2-Minute Noodles 70g',
      brand: 'Maggi',
      companyName: 'Nestle India',
      category: 'Noodles',
      unit: '70 g',
      mrp: 60,
      listedSellingPrice: 50,
      stockQty: 20,
      unitsSold: 10,
      revenue: 500,
      avgBilledPrice: 50,
      minBilledPrice: 48,
      maxBilledPrice: 52,
      lastUpdatedMs: 1_760_000_000_000,
      matchedKeyword: 'Maggi',
    },
    {
      retailerUid: 'ret-2',
      shopName: 'Lakshmi Mart',
      shopCategory: 'Supermarket',
      state: 'Tamil Nadu',
      city: 'Chennai',
      area: 'Adyar',
      pincode: '600020',
      barcode: '8901058851234',
      productName: 'Maggi 2-Minute Noodles 70g',
      brand: 'Maggi',
      companyName: 'Nestle India',
      category: 'Noodles',
      unit: '70 g',
      mrp: 60,
      listedSellingPrice: 65,
      stockQty: 15,
      unitsSold: 4,
      revenue: 260,
      avgBilledPrice: 65,
      minBilledPrice: 65,
      maxBilledPrice: 65,
      lastUpdatedMs: 1_760_000_100_000,
      matchedKeyword: 'Maggi',
    },
  ]);

  assert.equal(res.kpis.storeSkuBelowMrpCount, 1);
  assert.equal(res.kpis.storeSkuAboveMrpCount, 1);
  assert.equal(res.kpis.storesDiscountingCount, 1);
  assert.equal(res.kpis.storesOverchargingCount, 1);
  assert.equal(res.kpis.billedLeakageRs, 100);
  assert.equal(res.kpis.leakageBasis, 'billed_sales');

  const prabuRow = res.storeSkuPricing.find((r) => r.retailerUid === 'ret-1')!;
  assert.equal(prabuRow.pricingStatus, 'below_mrp');
  assert.equal(prabuRow.priceDiffRs, -10);
  assert.equal(prabuRow.priceDiffPct, -16.7);
  assert.equal(prabuRow.priceRealizationPct, 83.3);
  assert.equal(prabuRow.billedLeakageRs, 100);

  const lakshmiRow = res.storeSkuPricing.find((r) => r.retailerUid === 'ret-2')!;
  assert.equal(lakshmiRow.pricingStatus, 'above_mrp');
  assert.equal(lakshmiRow.priceDiffRs, 5);
  assert.equal(lakshmiRow.priceDiffPct, 8.3);

  assert.equal(res.skuPricing.length, 1);
  assert.equal(res.skuPricing[0].storesBelowMrp, 1);
  assert.equal(res.skuPricing[0].storesAboveMrp, 1);
  assert.equal(res.geoPricing.length, 2);
});

test('computePricingCompliance falls back to shelf discount exposure when zero units sold', () => {
  const res = computePricingCompliance([
    {
      retailerUid: 'ret-1',
      shopName: 'Prabu Store',
      shopCategory: 'Kirana',
      state: 'Tamil Nadu',
      city: 'Chennai',
      area: 'Velachery',
      pincode: '600042',
      barcode: '123456',
      productName: 'Maggi Pack',
      brand: 'Maggi',
      companyName: 'Nestle',
      category: 'Noodles',
      unit: '70g',
      mrp: 60,
      listedSellingPrice: 50,
      stockQty: 12,
      unitsSold: 0,
      revenue: 0,
      avgBilledPrice: null,
      minBilledPrice: null,
      maxBilledPrice: null,
      lastUpdatedMs: 1_760_000_000_000,
    },
  ]);

  assert.equal(res.kpis.leakageBasis, 'listed_shelf');
  assert.equal(res.kpis.shelfExposureRs, 120);
  assert.equal(res.kpis.totalPriceLeakageRs, 120);
  assert.equal(res.storeSkuPricing[0].effectiveSellingPrice, 50);
  assert.equal(res.storeSkuPricing[0].priceDiffPct, -16.7);
});
