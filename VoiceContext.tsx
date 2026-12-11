import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Mic, MicOff, X } from 'lucide-react';
import {
  formatVoiceValueForField,
  parseVoiceUtterance,
  type VoiceCommandType,
  type VoiceFieldMode,
  type VoiceLang,
} from '../services/voiceCommandEngine';
import {
  globalVoiceCoordinator,
  isSpeechRecognitionSupported,
} from '../services/voiceCoordinator';

export interface StartFieldVoiceParams {
  fieldId: string;
  fieldLabel?: string;
  mode?: VoiceFieldMode;
  onValue: (formattedValue: string, rawCleaned: string) => void;
  onCommand?: (command: VoiceCommandType) => void;
}

export interface StartSequentialVoiceParams {
  fieldId: string;
  stepLabel?: string;
  onUtterance: (
    rawTranscript: string,
    parsed: ReturnType<typeof parseVoiceUtterance>
  ) => void;
  onStopCallback?: () => void;
}

export interface StartCustomVoiceParams {
  fieldId: string;
  langOverride?: VoiceLang;
  label?: string;
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (friendly: string) => void;
  onStop?: () => void;
}

export interface StartPhoneVoiceParams {
  fieldId: string;
  fieldLabel?: string;
  initialDigits?: string;
  onDigitsChange: (accumulatedDigits: string, isInterim: boolean) => void;
  onUncertain?: (message: string) => void;
  onError?: (friendly: string) => void;
  onStopCallback?: () => void;
}

interface VoiceContextValue {
  lang: VoiceLang;
  setLang: (lang: VoiceLang) => void;
  activeFieldId: string | null;
  activeFieldLabel: string | null;
  isSequential: boolean;
  interimTranscript: string;
  statusMessage: string | null;
  errorMessage: string | null;
  isSupported: boolean;
  startFieldVoice: (params: StartFieldVoiceParams) => void;
  startPhoneVoice: (params: StartPhoneVoiceParams) => void;
  startSequentialVoice: (params: StartSequentialVoiceParams) => void;
  startCustomLiveVoice: (params: StartCustomVoiceParams) => void;
  stopVoice: (onlyIfFieldId?: string) => void;
  clearFeedback: () => void;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);

export const VoiceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLang] = useState<VoiceLang>('ur-PK');
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [activeFieldLabel, setActiveFieldLabel] = useState<string | null>(null);
  const [isSequential, setIsSequential] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isSupported = isSpeechRecognitionSupported();

  useEffect(() => {
    return () => {
      globalVoiceCoordinator.stop();
    };
  }, []);

  // Automatically stop single-field listening if the user switches focus to another form field
  useEffect(() => {
    if (!activeFieldId || isSequential || typeof document === 'undefined') return;

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-voice-control="true"]')) return;
      const tag = target.tagName;
      if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') return;
      const focusedFieldId = target.getAttribute('data-voice-field-id');
      if (focusedFieldId !== activeFieldId) {
        globalVoiceCoordinator.stop(activeFieldId);
      }
    };

    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [activeFieldId, isSequential]);

  useEffect(() => {
    if (activeFieldId || !statusMessage) return;
    const t = setTimeout(() => {
      setStatusMessage(null);
    }, 4000);
    return () => clearTimeout(t);
  }, [activeFieldId, statusMessage]);

  const clearFeedback = useCallback(() => {
    setStatusMessage(null);
    setErrorMessage(null);
    setInterimTranscript('');
  }, []);

  const stopVoice = useCallback((onlyIfFieldId?: string) => {
    globalVoiceCoordinator.stop(onlyIfFieldId);
  }, []);

  const startFieldVoice = useCallback(
    ({ fieldId, fieldLabel, mode = 'text', onValue, onCommand }: StartFieldVoiceParams) => {
      if (globalVoiceCoordinator.getActiveFieldId() === fieldId) {
        globalVoiceCoordinator.stop(fieldId);
        return;
      }

      setErrorMessage(null);
      setInterimTranscript('');
      setIsSequential(false);
      setActiveFieldId(fieldId);
      setActiveFieldLabel(fieldLabel || fieldId);
      setStatusMessage(
        `${fieldLabel ? `${fieldLabel}: ` : ''}Listening (${lang === 'ur-PK' ? 'Urdu / Mixed' : 'English'}) — pause freely, tap Stop when done`
      );

      globalVoiceCoordinator.start({
        fieldId,
        lang,
        mode: 'single',
        keepAlive: true,
        emitFinalMode: 'incremental',
        stopOnNavigationCommand: true,
        maxSilentRestarts: 5,
        maxTotalRestarts: 20,
        maxIdleMs: 30_000,
        onInterim: (text) => {
          setInterimTranscript(text);
        },
        onFinal: (accumulatedClean, latestChunk) => {
          const latestParsed = latestChunk
            ? parseVoiceUtterance(latestChunk)
            : { command: 'NONE' as VoiceCommandType, cleanedText: '' };

          if (accumulatedClean) {
            const formatted = formatVoiceValueForField(accumulatedClean, mode);
            if (mode === 'number' && !formatted) {
              setErrorMessage(
                `No numeric value found in "${accumulatedClean}". Speak digits or Urdu/English numbers (e.g. پچیس, دو ہزار پانچ سو).`
              );
            } else if (mode === 'phone' && !formatted) {
              setErrorMessage(
                `No digits recognized in "${accumulatedClean}". Speak mobile digits clearly.`
              );
            } else if (formatted || mode === 'text') {
              setErrorMessage(null);
              onValue(formatted, accumulatedClean);
              setStatusMessage(
                `${fieldLabel || 'Field'} updated: "${formatted || accumulatedClean}" (still listening...)`
              );
            }
          }

          if (latestParsed.command === 'STOP') {
            onCommand?.('STOP');
            setStatusMessage('Voice input stopped.');
          } else if (latestParsed.command !== 'NONE') {
            onCommand?.(latestParsed.command);
          }
        },
        onSilenceTimeout: (msg) => {
          setStatusMessage(msg);
        },
        onError: (friendly) => {
          setErrorMessage(friendly);
          setStatusMessage(null);
        },
        onStop: () => {
          setActiveFieldId((cur) => (cur === fieldId ? null : cur));
          setActiveFieldLabel((cur) => (cur === (fieldLabel || fieldId) ? null : cur));
          setIsSequential(false);
          setInterimTranscript('');
        },
      });
    },
    [lang]
  );

  const startPhoneVoice = useCallback(
    ({
      fieldId,
      fieldLabel,
      initialDigits = '',
      onDigitsChange,
      onUncertain,
      onError,
      onStopCallback,
    }: StartPhoneVoiceParams) => {
      if (globalVoiceCoordinator.getActiveFieldId() === fieldId) {
        globalVoiceCoordinator.stop(fieldId);
        return;
      }

      setErrorMessage(null);
      setInterimTranscript(initialDigits);
      setIsSequential(false);
      setActiveFieldId(fieldId);
      setActiveFieldLabel(fieldLabel || 'Mobile Number');
      setStatusMessage(
        `${fieldLabel || 'Mobile Number'}: Speak digits one by one or in 3–4 digit groups (${lang === 'ur-PK' ? 'Urdu / Mixed' : 'English'})`
      );

      globalVoiceCoordinator.start({
        fieldId,
        lang,
        mode: 'phone',
        initialDigits,
        keepAlive: true,
        maxSilentRestarts: 6,
        maxTotalRestarts: 25,
        maxIdleMs: 35_000,
        onInterim: (digitsPreview) => {
          setInterimTranscript(digitsPreview);
          onDigitsChange(digitsPreview, true);
        },
        onFinal: (accumulatedDigits) => {
          setErrorMessage(null);
          setInterimTranscript(accumulatedDigits);
          onDigitsChange(accumulatedDigits, false);
          setStatusMessage(
            `Captured ${accumulatedDigits.replace(/\D/g, '').length} digits: "${accumulatedDigits}" (keep speaking or tap Stop to review)`
          );
        },
        onUncertainSpeech: (msg) => {
          onUncertain?.(msg);
          setStatusMessage(msg);
        },
        onSilenceTimeout: (msg) => {
          setStatusMessage(msg);
        },
        onError: (friendly) => {
          setErrorMessage(friendly);
          setStatusMessage(null);
          onError?.(friendly);
        },
        onStop: () => {
          setActiveFieldId((cur) => (cur === fieldId ? null : cur));
          setActiveFieldLabel((cur) => (cur === (fieldLabel || 'Mobile Number') ? null : cur));
          setIsSequential(false);
          setInterimTranscript('');
          onStopCallback?.();
        },
      });
    },
    [lang]
  );

  const startSequentialVoice = useCallback(
    ({ fieldId, stepLabel, onUtterance, onStopCallback }: StartSequentialVoiceParams) => {
      if (globalVoiceCoordinator.getActiveFieldId() === fieldId) {
        globalVoiceCoordinator.stop(fieldId);
        return;
      }

      setErrorMessage(null);
      setInterimTranscript('');
      setIsSequential(true);
      setActiveFieldId(fieldId);
      setActiveFieldLabel(stepLabel || 'Sequential Invoice Voice');
      setStatusMessage(
        `Sequential Voice Active (${lang === 'ur-PK' ? 'Urdu / Mixed' : 'English'}) — say Next / اگلا or Stop / بند`
      );

      globalVoiceCoordinator.start({
        fieldId,
        lang,
        mode: 'sequential',
        keepAlive: true,
        maxSilentRestarts: 6,
        maxTotalRestarts: 25,
        maxIdleMs: 45_000,
        onInterim: (text) => {
          setInterimTranscript(text);
        },
        onFinal: (rawText) => {
          const parsed = parseVoiceUtterance(rawText);
          onUtterance(rawText, parsed);
        },
        onSilenceTimeout: (msg) => {
          setStatusMessage(msg);
        },
        onError: (friendly) => {
          setErrorMessage(friendly);
          setStatusMessage(null);
        },
        onStop: () => {
          setActiveFieldId((cur) => (cur === fieldId ? null : cur));
          setActiveFieldLabel(null);
          setIsSequential(false);
          setInterimTranscript('');
          onStopCallback?.();
        },
      });
    },
    [lang]
  );

  const startCustomLiveVoice = useCallback(
    ({
      fieldId,
      langOverride,
      label,
      onInterim,
      onFinal,
      onError,
      onStop,
    }: StartCustomVoiceParams) => {
      if (globalVoiceCoordinator.getActiveFieldId() === fieldId) {
        globalVoiceCoordinator.stop(fieldId);
        return;
      }

      const effectiveLang = langOverride ?? lang;
      setErrorMessage(null);
      setInterimTranscript('');
      setIsSequential(false);
      setActiveFieldId(fieldId);
      setActiveFieldLabel(label || 'Voice Input');
      setStatusMessage(
        `Listening (${effectiveLang}) — speak full order, tap Stop when finished`
      );

      globalVoiceCoordinator.start({
        fieldId,
        lang: effectiveLang,
        mode: 'single',
        keepAlive: true,
        emitFinalMode: 'complete',
        maxSilentRestarts: 5,
        maxTotalRestarts: 20,
        maxIdleMs: 35_000,
        onInterim: (text) => {
          setInterimTranscript(text);
          onInterim?.(text);
        },
        onFinal: (text) => {
          onFinal(text);
          setStatusMessage(null);
        },
        onSilenceTimeout: (msg) => {
          setStatusMessage(msg);
        },
        onError: (friendly) => {
          setErrorMessage(friendly);
          onError?.(friendly);
        },
        onStop: () => {
          setActiveFieldId((cur) => (cur === fieldId ? null : cur));
          setActiveFieldLabel(null);
          setIsSequential(false);
          setInterimTranscript('');
          onStop?.();
        },
      });
    },
    [lang]
  );

  const showFloatingBar = Boolean(activeFieldId || errorMessage || statusMessage);

  return (
    <VoiceContext.Provider
      value={{
        lang,
        setLang,
        activeFieldId,
        activeFieldLabel,
        isSequential,
        interimTranscript,
        statusMessage,
        errorMessage,
        isSupported,
        startFieldVoice,
        startPhoneVoice,
        startSequentialVoice,
        startCustomLiveVoice,
        stopVoice,
        clearFeedback,
      }}
    >
      {children}

      {showFloatingBar && (
        <div
          data-voice-control="true"
          className="no-print fixed bottom-16 lg:bottom-5 right-4 left-4 sm:left-auto sm:w-96 z-50"
        >
          <div
            className={`rounded-xl border shadow-lg px-3.5 py-2.5 text-xs flex items-start justify-between gap-3 ${
              errorMessage
                ? 'bg-red-50 border-red-200 text-red-900'
                : activeFieldId
                ? 'bg-slate-900 border-slate-700 text-white'
                : 'bg-white border-slate-200 text-slate-800'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className={`mt-0.5 p-1.5 rounded-lg shrink-0 ${
                  errorMessage
                    ? 'bg-red-100 text-red-700'
                    : activeFieldId
                    ? 'bg-red-600 text-white animate-pulse'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold truncate flex items-center gap-2">
                  <span>
                    {errorMessage
                      ? 'Voice Input Notice'
                      : activeFieldId
                      ? activeFieldLabel || (isSequential ? 'Sequential Voice' : 'Listening')
                      : 'Voice Status'}
                  </span>
                  {activeFieldId && !errorMessage && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-600/20 text-red-300 text-[10px] font-semibold uppercase tracking-wide">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-ping" />
                      Live
                    </span>
                  )}
                </div>
                <div
                  className={`mt-0.5 break-words ${
                    errorMessage
                      ? 'text-red-700'
                      : activeFieldId
                      ? 'text-slate-300'
                      : 'text-slate-600'
                  }`}
                >
                  {errorMessage ||
                    (interimTranscript
                      ? `Heard: "${interimTranscript}"`
                      : statusMessage || 'Speak clearly...')}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeFieldId && !errorMessage && (
                <button
                  type="button"
                  data-voice-control="true"
                  onClick={() => setLang(lang === 'ur-PK' ? 'en-PK' : 'ur-PK')}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-amber-300"
                  title="Switch Voice Language"
                >
                  {lang === 'ur-PK' ? 'UR' : 'EN'}
                </button>
              )}
              {activeFieldId ? (
                <button
                  type="button"
                  data-voice-control="true"
                  onClick={() => stopVoice()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold"
                >
                  <MicOff className="w-3 h-3" />
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  data-voice-control="true"
                  onClick={clearFeedback}
                  className={`p-1 rounded ${
                    errorMessage
                      ? 'hover:bg-red-100 text-red-700'
                      : 'hover:bg-slate-100 text-slate-500'
                  }`}
                  aria-label="Dismiss voice notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </VoiceContext.Provider>
  );
};

export function useVoiceContext(): VoiceContextValue {
  const ctx = useContext(VoiceContext);
  if (!ctx) {
    throw new Error('useVoiceContext must be used inside <VoiceProvider>.');
  }
  return ctx;
}
