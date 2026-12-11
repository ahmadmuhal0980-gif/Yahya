import React, { useState } from 'react';
import { Download, FileSpreadsheet, ShieldCheck } from 'lucide-react';
import {
  exportBusinessBackup,
  exportInvoicesCSV,
  updateStaffRole,
} from '../services/accountingService';
import type {
  Expense,
  Invoice,
  LedgerEntry,
  Party,
  Product,
  ProductCost,
  UserProfile,
  UserRole,
} from '../types';

interface StaffRolesViewProps {
  currentUid: string;
  staffUsers: UserProfile[];
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  onOpenExportCenter?: () => void;
}

export const StaffRolesView: React.FC<StaffRolesViewProps> = ({
  currentUid,
  staffUsers,
  parties,
  products,
  productCosts,
  invoices,
  ledgerEntries,
  expenses,
  onOpenExportCenter,
}) => {
  const [savingUid, setSavingUid] = useState<string | null>(null);

  const handleRoleChange = async (user: UserProfile, newRole: UserRole) => {
    setSavingUid(user.uid);
    try {
      await updateStaffRole(user.uid, newRole, newRole !== 'pending');
    } finally {
      setSavingUid(null);
    }
  };

  const handleToggleActive = async (user: UserProfile) => {
    if (user.uid === currentUid) return;
    setSavingUid(user.uid);
    try {
      await updateStaffRole(user.uid, user.role, !user.active);
    } finally {
      setSavingUid(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Backup & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Accounting Backups &amp; Exports
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Download complete JSON database snapshots or CSV invoice ledgers for Google Drive archival.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => exportInvoicesCSV(invoices)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Invoices CSV
          </button>
          <button
            type="button"
            onClick={() =>
              exportBusinessBackup({
                parties,
                products,
                productCosts,
                invoices,
                ledgerEntries,
                expenses,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download Full JSON Backup
          </button>
          {onOpenExportCenter && (
            <button
              type="button"
              onClick={onOpenExportCenter}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 whitespace-nowrap"
            >
              Open Full Paginated Export
            </button>
          )}
        </div>
      </div>

      {/* Staff Access Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Staff Role-Based Access Control (RBAC)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              New Google sign-ins start as Pending until approved by an Owner.
            </p>
          </div>
          <ShieldCheck className="w-5 h-5 text-amber-600" />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2.5 px-4 font-medium">Staff Member</th>
                <th className="py-2.5 px-4 font-medium">Email</th>
                <th className="py-2.5 px-4 font-medium">Assigned Role</th>
                <th className="py-2.5 px-4 font-medium">Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {staffUsers.map((u) => {
                const isSelf = u.uid === currentUid;
                return (
                  <tr key={u.uid} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {u.name} {isSelf && <span className="text-xs text-slate-400">(You)</span>}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">{u.email}</td>
                    <td className="py-3 px-4">
                      <select
                        disabled={isSelf || savingUid === u.uid}
                        value={u.role === 'manager' || u.role === 'cashier' ? 'representative' : u.role}
                        onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-60"
                      >
                        <option value="owner">Owner (Full Access)</option>
                        <option value="representative">Representative (Sales, Purchases, Stock &amp; Khata)</option>
                        <option value="pending">Pending Approval</option>
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled={isSelf || savingUid === u.uid}
                        onClick={() => void handleToggleActive(u)}
                        className={`px-3 py-1 text-xs font-medium rounded-md border transition-colors ${
                          u.active
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-slate-100 border-slate-200 text-slate-600'
                        } disabled:opacity-50`}
                      >
                        {u.active ? 'Active' : 'Suspended'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Role Matrix Reference */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h4 className="text-sm font-semibold text-slate-900 mb-3">
          Security Rules Enforcement Matrix
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="font-semibold text-slate-900 mb-1">Owner (Full Access)</div>
            <p className="text-slate-600 leading-relaxed">
              Full access to Profit &amp; Loss reports, cost margins, inventory valuation, shop/factory expenses, voiding past invoices, staff role approvals, and JSON/CSV accounting backups.
            </p>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="font-semibold text-slate-900 mb-1">Representative</div>
            <p className="text-slate-600 leading-relaxed">
              Can manage products and inventory, create sales invoices, purchase bills, and returns (typed or Urdu/English voice), manage customer and vendor accounts, and record payments. Profit &amp; Loss, expenses, cost margins, and owner-only financial reports are restricted.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
