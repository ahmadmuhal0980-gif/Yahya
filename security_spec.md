# Yahya Business Hub — Firestore Security Specification

## 1. Data Invariants
1. **Identity & Role Integrity**: Users cannot self-assign `owner` or `representative` roles on registration; non-bootstrapped accounts register strictly as `pending` (`active: false`) until approved by an Owner.
2. **Owner vs. Representative Access Control**:
   - **Owner**: Full read/write/delete access across all collections, including Profit & Loss operating `expenses`, voiding invoices, deleting records, and approving staff roles in `users`.
   - **Representative**: Active operational access to `parties`, `products`, `product_costs` (for weighted-average COGS updates on purchases), `invoices` (`SALE`, `PURCHASE`, `RETURN`), and `ledger_entries`, with zero access to `expenses`, invoice voiding/deletion, or `users` management.
   - **Pending / Unauthenticated / Unverified**: Zero access to any customer, vendor, stock, invoice, ledger, or expense records.
3. **Referential & Batch Atomicity**: Every `product_costs/{productId}` requires a matching `products/{productId}` (`existsAfter`). Every `invoice` and `ledger_entry` requires a valid `partyId` (`existsAfter`).
4. **Temporal & Immutable Integrity**: All `createdAt` and `updatedAt` fields must equal `request.time`. `createdBy`, `createdAt`, `openingBalance`, and document IDs are immutable after creation; `ledger_entries` are strictly append-only (`allow update: if false`).
5. **Terminal State Locking**: Once an invoice reaches `status == 'voided'`, no further updates are permitted (`existing().status != 'voided'`).
6. **Bounded Payloads & Path Hardening**: All document IDs match `^[a-zA-Z0-9_-]+$` (`<= 128` chars), all strings enforce explicit `.size()` bounds, `discount <= subtotal`, `amountPaid <= netTotal`, and `invoice.items` is strictly bounded (`1..30` items).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Elevation**: New user registers `/users/{uid}` with `role: "owner", active: true`. -> Must fail (`PERMISSION_DENIED`).
2. **Shadow Field Injection**: Create `/products/{id}` with extra ghost field `isVerified: true`. -> Must fail.
3. **Spoofed CreatedBy**: Representative creates `/invoices/{id}` with `createdBy: "other_uid"`. -> Must fail.
4. **Unverified Email Bypass**: User with `email: "yahyahardware2025@gmail.com"` and `email_verified: false` tries to read `/expenses`. -> Must fail.
5. **Pending User Party Read**: Pending (inactive) user attempts `get` or `list` on `/parties`. -> Must fail.
6. **Representative Expense Read**: Representative attempts `get` or `list` on `/expenses`. -> Must fail.
7. **Representative Voiding Invoice**: Representative attempts to `update` `/invoices/{id}` to `status: "voided"`. -> Must fail.
8. **Orphaned Invoice**: Staff attempts to create `/invoices/{id}` with nonexistent `partyId: "ghost_party"`. -> Must fail.
9. **Path ID Poisoning**: Request targets `/products/bad$id..with..chars`. -> Must fail.
10. **Client Timestamp Forgery**: Create `/expenses/{id}` with backdated `createdAt` not matching `request.time`. -> Must fail.
11. **Oversized Invoice Array**: Create `/invoices/{id}` with `items.size() == 31` or empty `items: []`. -> Must fail.
12. **Double-Voiding / Un-Voiding Invoice**: Owner attempts to `update` an already `voided` invoice back to `active`. -> Must fail.
