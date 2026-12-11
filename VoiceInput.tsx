import React from 'react';
import { Mic, MicOff } from 'lucide-react';
import type { VoiceCommandType, VoiceFieldMode } from '../services/voiceCommandEngine';
import { useVoiceContext } from './VoiceContext';

interface VoiceMicButtonProps {
  fieldId: string;
  fieldLabel?: string;
  mode?: VoiceFieldMode;
  onVoiceValue: (formattedValue: string, rawCleaned: string) => void;
  onVoiceCommand?: (command: VoiceCommandType) => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}

export const VoiceMicButton: React.FC<VoiceMicButtonProps> = ({
  fieldId,
  fieldLabel,
  mode = 'text',
  onVoiceValue,
  onVoiceCommand,
  disabled = false,
  className = '',
  title,
}) => {
  const { activeFieldId, isSupported, lang, startFieldVoice } = useVoiceContext();
  const isListening = activeFieldId === fieldId;

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    startFieldVoice({
      fieldId,
      fieldLabel,
      mode,
      onValue: onVoiceValue,
      onCommand: onVoiceCommand,
    });
  };

  const tooltip = !isSupported
    ? 'Live browser voice input unavailable here — type manually'
    : isListening
    ? `Listening (${lang}) — tap to stop`
    : title || `Speak ${fieldLabel || 'value'} (${lang === 'ur-PK' ? 'Urdu / English' : 'English'})`;

  return (
    <button
      type="button"
      data-voice-control="true"
      onClick={handleClick}
      disabled={disabled}
      aria-label={isListening ? `Stop voice input for ${fieldLabel || fieldId}` : `Voice input for ${fieldLabel || fieldId}`}
      aria-pressed={isListening}
      title={tooltip}
      className={`no-print inline-flex items-center justify-center rounded-md transition-colors shrink-0 ${
        isListening
          ? 'bg-red-600 text-white hover:bg-red-700 animate-pulse shadow-sm'
          : !isSupported
          ? 'text-slate-300 bg-transparent hover:text-slate-400'
          : 'text-slate-500 hover:text-amber-700 hover:bg-amber-50'
      } disabled:opacity-40 ${className}`}
    >
      {isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
    </button>
  );
};

export interface VoiceInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  fieldId: string;
  fieldLabel?: string;
  voiceMode?: VoiceFieldMode;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onVoiceValue: (formattedValue: string, rawCleaned: string) => void;
  onVoiceCommand?: (command: VoiceCommandType) => void;
  wrapperClassName?: string;
  highlightSequential?: boolean;
}

export const VoiceInput = React.forwardRef<HTMLInputElement, VoiceInputProps>(
  (
    {
      fieldId,
      fieldLabel,
      voiceMode,
      className = '',
      wrapperClassName = '',
      onVoiceValue,
      onVoiceCommand,
      highlightSequential = false,
      type = 'text',
      disabled,
      ...rest
    },
    ref
  ) => {
    const resolvedMode: VoiceFieldMode =
      voiceMode ?? (type === 'number' ? 'number' : 'text');

    return (
      <div className={`relative flex items-center ${wrapperClassName}`}>
        <input
          ref={ref}
          type={type}
          disabled={disabled}
          data-voice-field-id={fieldId}
          className={`${className} pr-8 ${
            highlightSequential ? 'ring-2 ring-amber-500 border-amber-500 bg-amber-50/40' : ''
          }`}
          {...rest}
        />
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center">
          <VoiceMicButton
            fieldId={fieldId}
            fieldLabel={fieldLabel}
            mode={resolvedMode}
            onVoiceValue={onVoiceValue}
            onVoiceCommand={onVoiceCommand}
            disabled={disabled}
            className="w-6 h-6"
          />
        </div>
      </div>
    );
  }
);
VoiceInput.displayName = 'VoiceInput';

export interface VoiceSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  fieldId: string;
  fieldLabel?: string;
  onVoiceMatch: (spokenText: string) => void;
  onVoiceCommand?: (command: VoiceCommandType) => void;
  wrapperClassName?: string;
  highlightSequential?: boolean;
}

export const VoiceSelect = React.forwardRef<HTMLSelectElement, VoiceSelectProps>(
  (
    {
      fieldId,
      fieldLabel,
      onVoiceMatch,
      onVoiceCommand,
      className = '',
      wrapperClassName = '',
      highlightSequential = false,
      disabled,
      children,
      ...rest
    },
    ref
  ) => {
    return (
      <div className={`flex items-center gap-1.5 ${wrapperClassName}`}>
        <select
          ref={ref}
          disabled={disabled}
          data-voice-field-id={fieldId}
          className={`${className} flex-1 min-w-0 ${
            highlightSequential ? 'ring-2 ring-amber-500 border-amber-500 bg-amber-50/40' : ''
          }`}
          {...rest}
        >
          {children}
        </select>
        <VoiceMicButton
          fieldId={fieldId}
          fieldLabel={fieldLabel}
          mode="text"
          onVoiceValue={(_formatted, rawCleaned) => {
            if (rawCleaned) onVoiceMatch(rawCleaned);
          }}
          onVoiceCommand={onVoiceCommand}
          disabled={disabled}
          className="w-8 h-8 border border-slate-200 bg-slate-50 hover:border-amber-300"
        />
      </div>
    );
  }
);
VoiceSelect.displayName = 'VoiceSelect';

export const VoiceLangSwitcher: React.FC = () => {
  const { lang, setLang } = useVoiceContext();

  return (
    <div
      className="no-print inline-flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-lg text-[11px]"
      title="Global Voice Input Language (Urdu / English)"
    >
      <Mic className="w-3 h-3 text-amber-700 ml-1.5 mr-0.5 shrink-0" />
      <button
        type="button"
        data-voice-control="true"
        onClick={() => setLang('ur-PK')}
        className={`px-2 py-1 rounded-md font-medium transition-colors ${
          lang === 'ur-PK' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        Urdu
      </button>
      <button
        type="button"
        data-voice-control="true"
        onClick={() => setLang('en-PK')}
        className={`px-2 py-1 rounded-md font-medium transition-colors ${
          lang === 'en-PK' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        EN
      </button>
    </div>
  );
};
