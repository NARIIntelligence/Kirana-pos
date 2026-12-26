# Security Specification — QuickBill Global

## Data Invariants
1. A `users/{uid}` document can only be read or updated by its owner (`request.auth.uid == uid`) or a `super_admin`. A non-admin user cannot self-assign or escalate `role` to `super_admin` (only the verified bootstrapped email `houseofnari797@gmail.com` can initialize as `super_admin`).
2. `global_products/{barcode}` contains zero PII. All authenticated users may read/list the master catalog in real time. Only users with `isSuperAdmin()` (`users/{uid}.role == 'super_admin'` or verified `houseofnari797@gmail.com`) may create, update, or delete global products.
3. Every subcollection under `retailers/{uid}/` (`overrides`, `custom_products`, `sales_bills`, `wholesale_bills`) is strictly isolated to `request.auth.uid == uid`. Cross-tenant reads and writes are unconditionally denied.
4. All document IDs (`uid`, `barcode`, `billId`) are validated with `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) on single-document operations.
5. All string fields enforce explicit `.size()` bounds; all line-item arrays (`items`) enforce `1 <= size <= 100` and element shape validation on index 0; all timestamps use `request.time`.
6. Every `create` enforces exact `hasAll` + `hasOnly` key lists (no shadow fields). Every `update` invokes `isValid[Entity](incoming())`, uses `affectedKeys().hasOnly(...)`, and locks immutable fields (`createdAt`, `barcode`, `email`).

## Dirty Dozen Payloads (All Must Return PERMISSION_DENIED)
1. **Privilege escalation on signup**: Retailer creates `/users/{uid}` with `{"role": "super_admin", ...}`.
2. **Role tampering on update**: Retailer updates `/users/{uid}` changing `role` from `"retailer"` to `"super_admin"`.
3. **Spoofed admin email**: Unverified token (`email_verified: false`) claiming `email: "houseofnari797@gmail.com"` writes `/global_products/890123`.
4. **Retailer writing global catalog**: Signed-in retailer attempts `setDoc` on `/global_products/890123`.
5. **Cross-tenant bill read**: Retailer A reads `/retailers/{retailerB}/sales_bills/b1`.
6. **Cross-tenant override write**: Retailer A writes `/retailers/{retailerB}/overrides/890123`.
7. **Shadow field injection**: Super Admin creates `/global_products/890123` with extra field `"isVerified": true`.
8. **Negative MRP / pricing**: Super Admin creates `/global_products/890123` with `"mrp": -50`.
9. **Empty or oversized items array**: Retailer creates `/retailers/{uid}/sales_bills/b1` with `"items": []` or `items.size() > 100`.
10. **Forged timestamp**: Retailer creates `/retailers/{uid}/sales_bills/b1` with client-forged `createdAt` instead of `request.time`.
11. **ID poisoning**: Retailer writes `/retailers/{uid}/custom_products/` with 200-char or special-char barcode ID.
12. **PII leak across accounts**: Retailer A calls `get` on `/users/{retailerB}` to read their email.
