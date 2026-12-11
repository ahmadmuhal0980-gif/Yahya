import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { computeSignedOpeningBalance } from '../services/accountingEngine';
import { saveParty } from '../services/accountingService';
import { findPartyByMobile, normalizeMobileNumber } from '../services/customerMobileEngine';
import type { AppSettings, Party, PartyType, UserRole } from '../types';
import { VoiceInput } from './VoiceInput';
import { MobileVoiceField } from './MobileVoiceField';

interface PartyFormModalProps {
  isOpen: boolean;
  userId: string;
  role?: UserRole;
  settings?: AppSettings;
  parties: Party[];
  canManageVendors: boolean;
  defaultPartyType?: PartyType;
  onClose: () => void;
  onPartyCreated: (partyId: string) => void;
}

export const PartyFormModal: React.FC<PartyFormModalProps> = ({
  isOpen,
  userId,
  role,
  settings,
  parties,
  canManageVendors,
  defaultPartyType = 'customer',
  onClose,
  onPartyCreated,
}) => {
  const [partyName, setPartyName] = useState('');
  const [partyUrdu, setPartyUrdu] = useState('');
  const [partyType, setPartyType] = useState<PartyType>(defaultPartyType);
  const [partyPhone, setPartyPhone] = useState('');
  const [isPhoneVoicePending, setIsPhoneVoicePending] = useState(false);
  const [partyCity, setPartyCity] = useState('');
  const [partyOpening, setPartyOpening] = useState('0');
  const [openingDirection, setOpeningDirection] = useState<'receivable' | 'payable'>(
    defaultPartyType === 'vendor' ? 'payable' : 'receivable'
  );
  const [partyCreditLimit, setPartyCreditLimit] = useState('100000');
  const [partyFormError, setPartyFormError] = useState<string | null>(null);
  const [isSavingParty, setIsSavingParty] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const initialType: PartyType = !canManageVendors ? 'customer' : defaultPartyType;
    setPartyType(initialType);
    setOpeningDirection(initialType === 'vendor' ? 'payable' : 'receivable');
    setPartyFormError(null);
  }, [isOpen, defaultPartyType, canManageVendors]);

  if (!isOpen) return null;

  const handleSaveParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partyName.trim()) return;
    setPartyFormError(null);

    if (isPhoneVoicePending) {
      setPartyFormError('Please confirm or clear the voice-recognized phone number first.');
      return;
    }

    if (partyPhone.trim() && normalizeMobileNumber(partyPhone)) {
      const existingByPhone = findPartyByMobile(parties, partyPhone);
      if (existingByPhone) {
        setPartyFormError(
          `A party with this mobile number already exists: "${existingByPhone.name}". Select them instead of creating a duplicate.`
        );
        return;
      }
    }

    setIsSavingParty(true);
    try {
      const opening = Number(partyOpening) || 0;
      const signedOpening = computeSignedOpeningBalance(opening, partyType, openingDirection);
      const newId = await saveParty(
        userId,
        {
          name: partyName,
          urduName: partyUrdu,
          type: partyType,
          phone: partyPhone,
          city: partyCity,
          openingBalance: signedOpening,
          creditLimit: Number(partyCreditLimit) || 0,
        },
        undefined,
        role && settings ? { role, settings } : undefined
      );
      setPartyName('');
      setPartyUrdu('');
      setPartyPhone('');
      setPartyCity('');
      setPartyOpening('0');
      setPartyFormError(null);
      onPartyCreated(newId);
      onClose();
    } catch (err) {
      setPartyFormError(err instanceof Error ? err.message : 'Unable to save party record.');
    } finally {
      setIsSavingParty(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <form
        onSubmit={(e) => void handleSaveParty(e)}
        className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6"
      >
        <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">
            {partyType === 'vendor' ? 'Add New Vendor' : 'Add Customer or Vendor'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3.5 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Party Name</label>
            <VoiceInput
              fieldId="party-name"
              fieldLabel="Party Name"
              voiceMode="text"
              type="text"
              required
              maxLength={100}
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              onVoiceValue={(val) => setPartyName(val)}
              placeholder="e.g. Usman Hardware & Paints"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Urdu Name (Voice Matching)
            </label>
            <VoiceInput
              fieldId="party-urdu-name"
              fieldLabel="Urdu Name"
              voiceMode="text"
              type="text"
              maxLength={100}
              value={partyUrdu}
              onChange={(e) => setPartyUrdu(e.target.value)}
              onVoiceValue={(val) => setPartyUrdu(val)}
              placeholder="e.g. عثمان ہارڈویئر"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={partyType}
                onChange={(e) => {
                  const nextType = e.target.value as PartyType;
                  setPartyType(nextType);
                  setOpeningDirection(nextType === 'vendor' ? 'payable' : 'receivable');
                }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="customer">Customer</option>
                {canManageVendors && <option value="vendor">Vendor</option>}
                {canManageVendors && <option value="both">Both</option>}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
              <VoiceInput
                fieldId="party-city"
                fieldLabel="City"
                voiceMode="text"
                type="text"
                maxLength={60}
                value={partyCity}
                onChange={(e) => setPartyCity(e.target.value)}
                onVoiceValue={(val) => setPartyCity(val)}
                placeholder="Lahore"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className={isPhoneVoicePending ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <MobileVoiceField
                fieldId="party-phone"
                fieldLabel="Phone Number"
                maxLength={30}
                value={partyPhone}
                onChange={(val) => setPartyPhone(val)}
                onConfirmNumber={(confirmed) => setPartyPhone(confirmed)}
                onPendingChange={setIsPhoneVoicePending}
                placeholder="0300-1234567"
                inputClassName="w-full px-3 py-2 font-mono bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Opening Balance (Rs)
              </label>
              <VoiceInput
                fieldId="party-opening-balance"
                fieldLabel="Opening Balance"
                voiceMode="number"
                type="number"
                min="0"
                step="any"
                value={partyOpening}
                onChange={(e) => setPartyOpening(e.target.value)}
                onVoiceValue={(val) => {
                  if (val) setPartyOpening(val);
                }}
                className="w-full px-3 py-2 text-right font-mono bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Opening Balance Type
            </label>
            <select
              value={openingDirection}
              onChange={(e) =>
                setOpeningDirection(e.target.value as 'receivable' | 'payable')
              }
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="receivable">Receivable (Dr — Party owes us)</option>
              <option value="payable">Payable (Cr — We owe party)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Credit Limit (Rs)
            </label>
            <VoiceInput
              fieldId="party-credit-limit"
              fieldLabel="Credit Limit"
              voiceMode="number"
              type="number"
              min="0"
              step="any"
              value={partyCreditLimit}
              onChange={(e) => setPartyCreditLimit(e.target.value)}
              onVoiceValue={(val) => {
                if (val) setPartyCreditLimit(val);
              }}
              className="w-full px-3 py-2 text-right font-mono bg-slate-50 border border-slate-200 rounded-lg"
            />
          </div>
          {partyFormError && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {partyFormError}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSavingParty}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40"
          >
            {isSavingParty
              ? 'Saving...'
              : partyType === 'vendor'
              ? 'Create Vendor'
              : 'Create Party'}
          </button>
        </div>
      </form>
    </div>
  );
};
