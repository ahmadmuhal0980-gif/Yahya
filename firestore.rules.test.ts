/**
 * Security Rule Verification Matrix for Yahya Business Hub
 * Verifies all "Dirty Dozen" payloads against the proposed two-role (Owner / Representative) rules.
 */
export const dirtyDozenPayloads = [
  {
    name: '1. Self-Elevation on User Registration',
    path: '/users/attacker_uid',
    operation: 'create',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'attacker_uid', name: 'Attacker', email: 'attacker@example.com', role: 'owner', active: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Shadow Field Injection on Product',
    path: '/products/prod_01',
    operation: 'create',
    auth: { uid: 'owner_uid', email: 'yahyahardware2025@gmail.com', email_verified: true },
    payload: { productId: 'prod_01', hubId: 'yahya_main', sku: 'DL-01', name: 'Lock', urduAlias: 'Tala', category: 'Door Locks', unit: 'pcs', primaryVendorId: '', salePrice: 500, stockQty: 10, reorderLevel: 5, createdBy: 'owner_uid', isVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Spoofed createdBy on Invoice',
    path: '/invoices/inv_01',
    operation: 'create',
    auth: { uid: 'rep_uid', role: 'representative', email_verified: true },
    payload: { invoiceId: 'inv_01', createdBy: 'owner_uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Unverified Email Admin Spoof',
    path: '/expenses/exp_01',
    operation: 'get',
    auth: { uid: 'spoof_uid', email: 'yahyahardware2025@gmail.com', email_verified: false },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Pending User Reading Customer/Vendor Parties',
    path: '/parties/pty_01',
    operation: 'list',
    auth: { uid: 'pending_uid', role: 'pending', active: false, email_verified: true },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Representative Reading Shop Expenses (Owner-Only P&L Data)',
    path: '/expenses/exp_01',
    operation: 'list',
    auth: { uid: 'rep_uid', role: 'representative', active: true, email_verified: true },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Representative Attempting to Void an Invoice',
    path: '/invoices/inv_sale_01',
    operation: 'update',
    auth: { uid: 'rep_uid', role: 'representative', active: true, email_verified: true },
    payload: { status: 'voided' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Orphaned Invoice Without Party',
    path: '/invoices/inv_orphan',
    operation: 'create',
    auth: { uid: 'owner_uid', email: 'yahyahardware2025@gmail.com', email_verified: true },
    payload: { partyId: 'nonexistent_party' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Path Variable Poisoning',
    path: '/products/bad$id..with..chars',
    operation: 'create',
    auth: { uid: 'owner_uid', email: 'yahyahardware2025@gmail.com', email_verified: true },
    payload: {},
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Client Timestamp Forgery',
    path: '/expenses/exp_02',
    operation: 'create',
    auth: { uid: 'owner_uid', email: 'yahyahardware2025@gmail.com', email_verified: true },
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Oversized Invoice Items Array (>30)',
    path: '/invoices/inv_big',
    operation: 'create',
    auth: { uid: 'owner_uid', email: 'yahyahardware2025@gmail.com', email_verified: true },
    payload: { itemsCount: 31 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Mutating an Already Voided Invoice',
    path: '/invoices/inv_voided',
    operation: 'update',
    auth: { uid: 'owner_uid', email: 'yahyahardware2025@gmail.com', email_verified: true },
    payload: { status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
];

export const stockAdjustmentRulePayloads = [
  {
    name: 'S1. Unauthenticated or Pending User Creating Stock Adjustment',
    path: '/stock_adjustments/adj_01',
    operation: 'create',
    auth: { uid: 'pending_uid', role: 'pending', active: false, email_verified: true },
    payload: { productId: 'prd_1', physicalQty: 10 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'S2. Negative Physical Count Rejected by Rules',
    path: '/stock_adjustments/adj_02',
    operation: 'create',
    auth: { uid: 'owner_uid', role: 'owner', active: true, email_verified: true },
    payload: { productId: 'prd_1', systemQtyBefore: 5, physicalQty: -1, difference: -6, stockQtyAfter: -1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'S3. Updating or Deleting Immutable Stock Adjustment History Rejected',
    path: '/stock_adjustments/adj_01',
    operation: 'delete',
    auth: { uid: 'owner_uid', role: 'owner', active: true, email_verified: true },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
];

export const appSettingsRulePayloads = [
  {
    name: 'A1. Representative Attempting to Modify Application Settings',
    path: '/app_settings/yahya_main',
    operation: 'update',
    auth: { uid: 'rep_uid', role: 'representative', active: true, email_verified: true },
    payload: { settingsId: 'yahya_main', representativePermissions: { createPurchaseEntries: true } },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'A2. Unsafe javascript: Logo URL Rejected in App Settings',
    path: '/app_settings/yahya_main',
    operation: 'update',
    auth: { uid: 'owner_uid', role: 'owner', active: true, email_verified: true },
    payload: { settingsId: 'yahya_main', invoice: { logoUrl: 'javascript:alert(1)' } },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'A3. Deleting Application Settings Strictly Denied',
    path: '/app_settings/yahya_main',
    operation: 'delete',
    auth: { uid: 'owner_uid', role: 'owner', active: true, email_verified: true },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
];

export const staffSessionRulePayloads = [
  {
    name: 'SS1. Representative Attempting to List All Staff Sessions Denied',
    path: '/staff_sessions/sess_01',
    operation: 'list',
    auth: { uid: 'rep_uid', role: 'representative', active: true, email_verified: true },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'SS2. Staff Spoofing Another Staff Member UID on Session Create Denied',
    path: '/staff_sessions/sess_spoof',
    operation: 'create',
    auth: { uid: 'rep_uid', role: 'representative', active: true, email_verified: true },
    payload: { sessionId: 'sess_spoof', uid: 'owner_uid', status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'SS3. Deleting Staff Session Audit Records Strictly Denied',
    path: '/staff_sessions/sess_01',
    operation: 'delete',
    auth: { uid: 'owner_uid', role: 'owner', active: true, email_verified: true },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
];
