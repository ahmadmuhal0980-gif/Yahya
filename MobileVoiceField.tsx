import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Mic,
  MicOff,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  formatSpokenDigitsReadable,
  validateMobileNumber,
} from '../services/customerMobileEngine';
import type { VoiceCommandType } from '../services/voiceCommandEngine';
import { useVoiceContext } from './VoiceContext';

export interface MobileVoiceFieldProps {
  fieldId: string;
  fieldLabel?: string;
  value: string;
  onChange: (value: string) => void;
  onConfirmNumber: (confirmedValue: string) => void;
  onPendingChange?: (isPending: boolean) => void;
  onVoiceCommand?: (command: VoiceCommandType) => void;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  inputClassName?: string;
  confirmButtonLabel?: string;
  leftIcon?: React.ReactNode;
}

export const MobileVoiceField: React.FC<MobileVoiceFieldProps> = ({
  fieldId,
  fieldLabel = 'Mobile Number',
  value,
  onChange,
  onConfirmNumber,
  onPendingChange,
  placeholder = '0300-1234567',
  maxLength = 30,
  disabled = false,
  inputClassName = '',
  confirmButtonLabel = 'Confirm Number',
  leftIcon,
}) => {
  const { activeFieldId, isSupported, lang, startPhoneVoice, stopVoice } = useVoiceContext();
  const isListening = activeFieldId === fieldId;

  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [committedDigits, setCommittedDigits] = useState('');
  const [interimPreviewDigits, setInterimPreviewDigits] = useState('');
  const [isEditingInline, setIsEditingInline] = useState(false);
  const [uncertainHint, setUncertainHint] = useState<string | null>(null);

  const inlineEditRef = useRef<HTMLInputElement | null>(null);
  const committedDigitsRef = useRef(committedDigits);
  committedDigitsRef.current = committedDigits;

  useEffect(() => {
    onPendingChange?.(isReviewOpen || isListening);
  }, [isReviewOpen, isListening, onPendingChange]);

  useEffect(() => {
    if (isEditingInline) {
      inlineEditRef.current?.focus();
      inlineEditRef.current?.select();
    }
  }, [isEditingInline]);

  const startVoiceCapture = (seedDigits: string) => {
    if (disabled) return;
    setIsReviewOpen(true);
    setIsEditingInline(false);
    setUncertainHint(null);
    setCommittedDigits(seedDigits);
    committedDigitsRef.current = seedDigits;
    setInterimPreviewDigits(seedDigits);

    startPhoneVoice({
      fieldId,
      fieldLabel,
      initialDigits: seedDigits,
      onDigitsChange: (nextDigits, isInterim) => {
        if (isInterim) {
          // Never shorten already-committed digits on transient interim events
          setInterimPreviewDigits(
            nextDigits.length >= committedDigitsRef.current.length
              ? nextDigits
              : committedDigitsRef.current
          );
        } else {
          // Monotonic guard: preserve prior digits if an unexpected shorter final chunk arrives
          setCommittedDigits((prev) => {
            const safeNext = nextDigits.length >= prev.length ? nextDigits : prev;
            committedDigitsRef.current = safeNext;
            return safeNext;
          });
          setInterimPreviewDigits('');
        }
      },
      onUncertain: (msg) => {
        setUncertainHint(msg);
      },
      onStopCallback: () => {
        setInterimPreviewDigits('');
      },
    });
  };

  const handleMicToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;

    if (isListening) {
      stopVoice(fieldId);
      return;
    }

    // Seed with existing unconfirmed review digits or current manual digits when continuing
    const existingSeed = isReviewOpen
      ? committedDigits
      : value.replace(/[^+\d]/g, '').replace(/(?!^)\+/g, '');
    startVoiceCapture(existingSeed);
  };

  const handleContinueRecording = () => {
    startVoiceCapture(committedDigits);
  };

  const handleSpeakAgain = () => {
    if (isListening) {
      stopVoice(fieldId);
    }
    setTimeout(() => {
      startVoiceCapture('');
    }, 50);
  };

  const handleClearNumber = () => {
    if (isListening) {
      stopVoice(fieldId);
    }
    setCommittedDigits('');
    committedDigitsRef.current = '';
    setInterimPreviewDigits('');
    setUncertainHint(null);
    setIsEditingInline(false);
    setIsReviewOpen(false);
    onChange('');
  };

  const handleToggleEdit = () => {
    if (isListening) {
      stopVoice(fieldId);
    }
    setIsEditingInline((prev) => !prev);
  };

  const displayDigits = isListening
    ? interimPreviewDigits || committedDigits
    : committedDigits;
  const validation = validateMobileNumber(displayDigits);

  const handleConfirm = () => {
    if (isListening) {
      stopVoice(fieldId);
    }
    const candidate = (isListening ? interimPreviewDigits || committedDigits : committedDigits).trim();
    const check = validateMobileNumber(candidate);
    if (!check.isValid) {
      return;
    }
    setIsReviewOpen(false);
    setIsEditingInline(false);
    setUncertainHint(null);
    setCommittedDigits('');
    committedDigitsRef.current = '';
    onConfirmNumber(candidate);
  };

  const tooltip = !isSupported
    ? 'Live browser voice input unavailable here — type manually'
    : isListening
    ? `Listening for mobile digits (${lang}) — tap to stop`
    : `Speak ${fieldLabel} digits (${lang === 'ur-PK' ? 'Urdu / English' : 'English'})`;

  return (
    <div className="space-y-2">
      <div className="relative flex items-center">
        {leftIcon}
        <input
          type="tel"
          inputMode="tel"
          disabled={disabled}
          maxLength={maxLength}
          data-voice-field-id={fieldId}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          placeholder={placeholder}
          className={`${inputClassName} pr-10`}
        />
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center">
          <button
            type="button"
            data-voice-control="true"
            onClick={handleMicToggle}
            disabled={disabled}
            aria-label={isListening ? `Stop mobile voice input` : `Speak mobile number`}
            aria-pressed={isListening}
            title={tooltip}
            className={`no-print inline-flex items-center justify-center w-7 h-7 rounded-md transition-colors shrink-0 ${
              isListening
                ? 'bg-red-600 text-white hover:bg-red-700 animate-pulse shadow-sm'
                : !isSupported
                ? 'text-slate-300 bg-transparent hover:text-slate-400'
                : 'text-slate-500 hover:text-amber-700 hover:bg-amber-50'
            } disabled:opacity-40`}
          >
            {isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {(isReviewOpen || isListening) && (
        <div
          data-voice-control="true"
          className={`no-print rounded-xl border p-3.5 space-y-3 shadow-sm ${
            isListening
              ? 'bg-slate-900 text-white border-slate-700'
              : validation.isValid
              ? 'bg-emerald-50/70 text-slate-900 border-emerald-300'
              : 'bg-amber-50/80 text-slate-900 border-amber-300'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              {isListening ? (
                <span className="inline-flex items-center gap-1.5 text-red-300">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                  Dedicated Mobile Digit Mode ({lang === 'ur-PK' ? 'Urdu / English' : 'English'})
                </span>
              ) : validation.isValid ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Confirm Recognized Mobile Number
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  Review Mobile Number Before Saving
                </span>
              )}
            </div>

            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded font-semibold ${
                isListening
                  ? 'bg-slate-800 text-slate-200'
                  : validation.isValid
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-900'
              }`}
            >
              {validation.digitCount} digit{validation.digitCount === 1 ? '' : 's'}
            </span>
          </div>

          {isEditingInline ? (
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-600">
                Edit recognized digits manually:
              </label>
              <input
                ref={inlineEditRef}
                type="tel"
                inputMode="tel"
                maxLength={20}
                data-voice-control="true"
                value={committedDigits}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^+\d]/g, '').replace(/(?!^)\+/g, '');
                  setCommittedDigits(cleaned);
                  committedDigitsRef.current = cleaned;
                }}
                placeholder="03001234567"
                className="w-full px-3.5 py-2.5 text-xl font-mono font-bold tracking-wider bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          ) : (
            <div
              className={`px-3.5 py-3 rounded-lg border text-center ${
                isListening
                  ? 'bg-slate-800/90 border-slate-700'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div
                className={`text-2xl sm:text-3xl font-mono font-bold tracking-widest select-all break-all ${
                  isListening ? 'text-white' : 'text-slate-900'
                }`}
              >
                {displayDigits
                  ? formatSpokenDigitsReadable(displayDigits)
                  : isListening
                  ? 'Speak digits...'
                  : '—'}
              </div>
              {displayDigits && (
                <div
                  className={`mt-1 text-[11px] font-mono ${
                    isListening ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  Exact digits: {displayDigits}
                </div>
              )}
            </div>
          )}

          {isListening && (
            <p className="text-[11px] text-slate-300">
              Speak digits clearly (e.g. &ldquo;zero three zero zero&rdquo;, pause, &ldquo;one two three&rdquo;, pause, &ldquo;four five six seven&rdquo;). Previous digits stay saved across pauses.
            </p>
          )}

          {uncertainHint && (
            <div
              className={`px-2.5 py-1.5 rounded text-[11px] border ${
                isListening
                  ? 'bg-amber-950/60 border-amber-700 text-amber-200'
                  : 'bg-amber-100 border-amber-300 text-amber-900'
              }`}
            >
              {uncertainHint}
            </div>
          )}

          {!isListening && validation.warning && (
            <div className="px-3 py-2 rounded-lg bg-amber-100/90 border border-amber-300 text-xs text-amber-950 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{validation.warning}</span>
            </div>
          )}

          {!isListening && validation.isValid && (
            <div className="text-xs font-medium text-emerald-800">
              {validation.statusLabel} — confirm below before associating or saving.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {isListening ? (
              <button
                type="button"
                data-voice-control="true"
                onClick={() => stopVoice(fieldId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                <MicOff className="w-3.5 h-3.5" />
                Stop Listening
              </button>
            ) : (
              <button
                type="button"
                data-voice-control="true"
                onClick={handleConfirm}
                disabled={!validation.isValid}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Check className="w-3.5 h-3.5" />
                {confirmButtonLabel}
              </button>
            )}

            {!isListening && (
              <button
                type="button"
                data-voice-control="true"
                onClick={handleContinueRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700"
              >
                <Mic className="w-3.5 h-3.5" />
                {committedDigits ? 'Continue Recording' : 'Start Speaking'}
              </button>
            )}

            <button
              type="button"
              data-voice-control="true"
              onClick={handleSpeakAgain}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border ${
                isListening
                  ? 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Speak Again
            </button>

            <button
              type="button"
              data-voice-control="true"
              onClick={handleToggleEdit}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border ${
                isListening
                  ? 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              {isEditingInline ? 'Done Editing' : 'Edit Number'}
            </button>

            <button
              type="button"
              data-voice-control="true"
              onClick={handleClearNumber}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border ${
                isListening
                  ? 'bg-slate-800 border-slate-600 text-red-300 hover:bg-slate-700'
                  : 'bg-white border-red-200 text-red-700 hover:bg-red-50'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Number
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
