import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { dirtyDozenPayloads } from '../firestore.rules.test';

const rulesPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  firestore: Record<string, unknown>;
};

function getMatchBlock(collectionPattern: string): string {
  const escaped = collectionPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startMatch = rulesText.match(new RegExp(`match\\s+${escaped}\\s*\\{`));
  assert.ok(startMatch && startMatch.index !== undefined, `Missing match block for ${collectionPattern}`);
  const matchHeaderStart = startMatch.index;
  const openBraceIdx = startMatch.index + startMatch[0].length - 1;
  let depth = 0;
  for (let i = openBraceIdx; i < rulesText.length; i++) {
    if (rulesText[i] === '{') depth++;
    else if (rulesText[i] === '}') {
      depth--;
      if (depth === 0) {
        return rulesText.slice(matchHeaderStart, i + 1);
      }
    }
  }
  throw new Error(`Unclosed match block for ${collectionPattern}`);
}

test('1. Global default-deny safety net is present and zero public allow: if true rules exist', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
  assert.equal(/allow\s+[^;]*:\s*if\s+true\b/.test(rulesText), false);
});

test('2. Every collection in firebase-blueprint.json has an explicit hardened match block', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.ok(paths.length >= 7);
  for (const colPath of paths) {
    const block = getMatchBlock(colPath);
    assert.ok(block.length > 50, `Expected non-empty rules block for ${colPath}`);
    assert.match(block, /isValidId\(/, `Expected path ID validation in ${colPath}`);
  }
});

test('3. Two-role access helpers require email verification and active database role lookup', () => {
  assert.match(rulesText, /function isVerified\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;\s*\}/);
  assert.match(rulesText, /function hasActiveRole\(allowedRoles\)[\s\S]*exists\(callerDocPath\(\)\)[\s\S]*data\.active == true[\s\S]*data\.role in allowedRoles/);
  assert.match(rulesText, /function isOwner\(\)[\s\S]*isBootstrappedOwner\(\) \|\| hasActiveRole\(\['owner'\]\)/);
  assert.match(rulesText, /function isRepresentative\(\)[\s\S]*hasActiveRole\(\['representative', 'manager', 'cashier'\]\)/);
});

test('4. Customer/vendor PII (parties), inventory, invoices, and ledgers deny unauthenticated & pending users', () => {
  for (const col of ['/parties/{partyId}', '/products/{productId}', '/product_costs/{productId}', '/invoices/{invoiceId}', '/ledger_entries/{entryId}']) {
    const block = getMatchBlock(col);
    assert.match(block, /allow get:[^\n]*isStaff\(\)/, `${col} get must require active staff`);
    assert.match(block, /allow list:[^\n]*isStaff\(\)/, `${col} list must require active staff`);
    assert.match(block, /allow list:[^\n]*resource\.data\.hubId == 'yahya_main'/, `${col} list must scope hubId`);
    assert.match(block, /allow delete:[^\n]*isOwner\(\)/, `${col} delete must be Owner-only`);
  }
});

test('5. Owner-only P&L expenses, invoice voiding/mutability, and append-only ledger invariants hold', () => {
  const expenses = getMatchBlock('/expenses/{expenseId}');
  assert.match(expenses, /allow get:[^\n]*isOwner\(\)/);
  assert.match(expenses, /allow list:[^\n]*isOwner\(\)/);
  assert.match(expenses, /allow create:[^\n]*isOwner\(\)/);
  assert.match(expenses, /allow update:[^\n]*isOwner\(\)/);
  assert.match(expenses, /allow delete:[^\n]*isOwner\(\)/);
  assert.equal(/isStaff\(\)|isRepresentative\(\)/.test(expenses), false, 'Expenses must never allow Representative access');

  const invoices = getMatchBlock('/invoices/{invoiceId}');
  assert.match(invoices, /allow update:\s*if\s*isOwner\(\)/, 'Only Owner can update/void invoices');
  assert.match(invoices, /existing\(\)\.status\s*!=\s*'voided'/, 'Voided invoices must be terminally locked');

  const ledger = getMatchBlock('/ledger_entries/{entryId}');
  assert.match(ledger, /allow update:\s*if\s*false;/, 'Ledger entries must be append-only');
});

test('6. Entity validators enforce hasAll + hasOnly, request.time, and Dirty Dozen payloads map to guards', () => {
  for (const fnName of [
    'isValidUserProfile',
    'isValidParty',
    'isValidProduct',
    'isValidProductCost',
    'isValidInvoice',
    'isValidLedgerEntry',
    'isValidExpense',
    'isValidStockAdjustment',
    'isValidAppSettings',
    'isValidStaffSession',
  ]) {
    const fnMatch = rulesText.match(new RegExp(`function ${fnName}\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\s*\\}`));
    assert.ok(fnMatch, `Missing validator ${fnName}`);
    assert.match(fnMatch[0], /\.keys\(\)\.hasAll\(/, `${fnName} must enforce hasAll`);
    assert.match(fnMatch[0], /\.keys\(\)\.hasOnly\(/, `${fnName} must enforce hasOnly (no shadow fields)`);
  }

  // Verify all 12 Dirty Dozen scenarios are documented and covered
  assert.equal(dirtyDozenPayloads.length, 12);
  assert.ok(dirtyDozenPayloads.every((p) => p.expected === 'PERMISSION_DENIED'));
  assert.match(rulesText, /incoming\(\)\.role == 'pending' && incoming\(\)\.active == false/);
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /data\.items\.size\(\) >= 1 && data\.items\.size\(\) <= 30/);
  assert.match(rulesText, /existsAfter\(\/databases\/\$\(database\)\/documents\/parties\/\$\(incoming\(\)\.partyId\)\)/);
});

test('7. Stock adjustments are restricted to verified active staff, reject negative counts, and forbid update/delete', () => {
  const adjBlock = getMatchBlock('/stock_adjustments/{adjustmentId}');
  assert.match(adjBlock, /allow get:[^\n]*isStaff\(\)/);
  assert.match(adjBlock, /allow list:[^\n]*isStaff\(\)/);
  assert.match(adjBlock, /allow list:[^\n]*resource\.data\.hubId == 'yahya_main'/);
  assert.match(adjBlock, /allow create:[^\n]*isStaff\(\)/);
  assert.match(adjBlock, /isValidStockAdjustment\(incoming\(\), adjustmentId\)/);
  assert.match(adjBlock, /incoming\(\)\.createdBy == request\.auth\.uid/);
  assert.match(adjBlock, /incoming\(\)\.createdAt == request\.time/);
  assert.match(adjBlock, /existsAfter\(\/databases\/\$\(database\)\/documents\/products\/\$\(incoming\(\)\.productId\)\)/);
  assert.match(adjBlock, /allow update:\s*if\s*false;/);
  assert.match(adjBlock, /allow delete:\s*if\s*false;/);

  const fnMatch = rulesText.match(/function isValidStockAdjustment\([^)]*\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(fnMatch);
  assert.match(fnMatch[0], /data\.physicalQty is number && data\.physicalQty >= 0/);
  assert.match(fnMatch[0], /data\.difference != 0/);
  assert.match(fnMatch[0], /data\.stockQtyAfter is number && data\.stockQtyAfter >= 0/);

  const prodRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.equal(prodRules, rulesText, 'firestore.rules must stay in sync with DRAFT_firestore.rules');
});

test('8. App settings writes are strictly Owner-only and representative permissions enforce backend boundaries', () => {
  const settingsBlock = getMatchBlock('/app_settings/{settingsId}');
  assert.match(settingsBlock, /allow get:[^\n]*isStaff\(\)/);
  assert.match(settingsBlock, /allow list:[^\n]*isStaff\(\)/);
  assert.match(settingsBlock, /allow create:\s*if\s*isOwner\(\)/);
  assert.match(settingsBlock, /allow update:\s*if\s*isOwner\(\)/);
  assert.match(settingsBlock, /allow delete:\s*if\s*false;/);

  const invoicesBlock = getMatchBlock('/invoices/{invoiceId}');
  assert.match(invoicesBlock, /repPerm\('createSalesInvoices'\)/);
  assert.match(invoicesBlock, /repPerm\('createPurchaseEntries'\)/);

  const ledgerBlock = getMatchBlock('/ledger_entries/{entryId}');
  assert.match(ledgerBlock, /repPerm\('viewLedgers'\)/);
  assert.match(ledgerBlock, /repPerm\('createCustomerPayments'\)/);
  assert.match(ledgerBlock, /repPerm\('createVendorPayments'\)/);

  const productsBlock = getMatchBlock('/products/{productId}');
  assert.match(productsBlock, /repPerm\('manageProducts'\)/);
  assert.match(productsBlock, /repPerm\('viewInventory'\)/);
});

test('9. Staff login sessions enforce owner-only listing, caller UID binding, terminal end lock, and no deletion', () => {
  const sessionBlock = getMatchBlock('/staff_sessions/{sessionId}');
  assert.match(sessionBlock, /allow get:[\s\S]*?isOwner\(\)[\s\S]*?;/);
  assert.match(sessionBlock, /allow list:\s*if\s*isOwner\(\) && resource\.data\.hubId == 'yahya_main'/);
  assert.match(sessionBlock, /allow create:[\s\S]*?isStaff\(\)/);
  assert.match(sessionBlock, /incoming\(\)\.uid == request\.auth\.uid/);
  assert.match(sessionBlock, /incoming\(\)\.loginAt == request\.time/);
  assert.match(sessionBlock, /existing\(\)\.status == 'active'/);
  assert.match(sessionBlock, /incoming\(\)\.loginAt == existing\(\)\.loginAt/);
  assert.match(sessionBlock, /allow delete:\s*if\s*false;/);
});


