import React, { useRef, useState } from 'react';
import { Mic, MicOff, AudioWaveform, ArrowRight, Loader2 } from 'lucide-react';
import { useVoiceContext } from './VoiceContext';
import type { InvoiceType, Party, Product, VoiceParseResult } from '../types';

interface VoiceInvoicePanelProps {
  invoiceType: InvoiceType;
  parties: Party[];
  products: Product[];
  isOnline: boolean;
  onApplyParsed: (result: VoiceParseResult) => void;
}

const SAMPLE_PROMPTS = [
  {
    label: 'Urdu Sales Example',
    lang: 'ur-PK' as const,
    text: 'Ali Hardware ko 12 piece brass handle 850 ke hisab se aur 4 mortise lock dal dein, cash payment',
  },
  {
    label: 'English Sales Example',
    lang: 'en-PK' as const,
    text: 'Add 5 boxes of 12mm curtain brackets and 2 kitchen racks for Bilal Traders on credit',
  },
];

const PANEL_VOICE_ID = 'voice-invoice-panel-live';

export const VoiceInvoicePanel: React.FC<VoiceInvoicePanelProps> = ({
  invoiceType,
  parties,
  products,
  isOnline,
  onApplyParsed,
}) => {
  const {
    lang,
    setLang,
    activeFieldId,
    startCustomLiveVoice,
    stopVoice,
  } = useVoiceContext();
  const [transcript, setTranscript] = useState('');
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isListening = activeFieldId === PANEL_VOICE_ID;
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const parseTranscriptWithAI = async (textToParse: string) => {
    const clean = textToParse.trim();
    if (!clean) return;
    if (!isOnline) {
      setErrorMessage('Voice AI parsing requires an internet connection. You can type items manually offline.');
      return;
    }

    setIsParsing(true);
    setErrorMessage(null);
    setStatusMessage('Matching party, SKU aliases, quantities, and rates...');

    try {
      const response = await fetch('/api/voice/parse-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: clean,
          language: lang,
          invoiceType,
          parties: parties.map((p) => ({
            partyId: p.partyId,
            name: p.name,
            urduName: p.urduName,
            type: p.type,
          })),
          products: products.map((pr) => ({
            productId: pr.productId,
            sku: pr.sku,
            name: pr.name,
            urduAlias: pr.urduAlias,
            unit: pr.unit,
            salePrice: pr.salePrice,
          })),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Voice parsing failed.');
      }

      const parsed = data as VoiceParseResult;
      onApplyParsed(parsed);
      setStatusMessage(parsed.interpretationSummary || 'Invoice rows updated from voice command.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to parse voice command.');
      setStatusMessage(null);
    } finally {
      setIsParsing(false);
    }
  };

  const toggleSpeechRecognition = () => {
    setErrorMessage(null);
    if (isListening) {
      stopVoice(PANEL_VOICE_ID);
      return;
    }

    setStatusMessage(
      lang === 'ur-PK' ? 'Listening in Urdu (ur-PK)...' : 'Listening in English (en-PK)...'
    );

    startCustomLiveVoice({
      fieldId: PANEL_VOICE_ID,
      langOverride: lang,
      label: 'Full-Order Voice Billing',
      onInterim: (text) => {
        if (text) setTranscript(text);
      },
      onFinal: (spoken) => {
        setTranscript(spoken);
        if (spoken.trim()) {
          void parseTranscriptWithAI(spoken);
        }
      },
      onError: (friendly) => {
        setErrorMessage(`${friendly} You can also use "Audio Clip" mode.`);
        setStatusMessage(null);
      },
    });
  };

  const toggleAudioRecording = async () => {
    setErrorMessage(null);
    if (isRecordingAudio && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecordingAudio(false);
      return;
    }
    // Ensure live browser speech is stopped before opening MediaRecorder mic stream
    stopVoice();

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMessage('Microphone recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size === 0) return;

        setIsParsing(true);
        setStatusMessage('Transcribing shop audio with Gemini...');

        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const res = String(reader.result || '');
              resolve(res.split(',')[1] || '');
            };
            reader.onerror = () => reject(new Error('Failed to read audio recording.'));
            reader.readAsDataURL(blob);
          });

          const transRes = await fetch('/api/voice/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType, language: lang }),
          });
          const transData = await transRes.json();
          if (!transRes.ok) {
            throw new Error(transData.error || 'Audio transcription failed.');
          }
          const spoken = String(transData.transcript || '').trim();
          setTranscript(spoken);
          if (spoken) {
            await parseTranscriptWithAI(spoken);
          } else {
            setIsParsing(false);
            setStatusMessage('No speech detected in clip.');
          }
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : 'Audio transcription error.');
          setIsParsing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingAudio(true);
      setStatusMessage('Recording audio clip... Click Stop when finished.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Microphone permission denied.');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Bilingual Voice Billing (Urdu &amp; English)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Speak party, item, quantity, and rate in Urdu or English to auto-fill line items.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setLang('ur-PK')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              lang === 'ur-PK'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Urdu (ur-PK)
          </button>
          <button
            type="button"
            onClick={() => setLang('en-PK')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              lang === 'en-PK'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            English (en-PK)
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="flex-1 flex gap-2">
          <input
            type="text"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder={
              lang === 'ur-PK'
                ? 'e.g. Ali Hardware ko 12 piece brass handle 850 ke hisab se dal dein'
                : 'e.g. Add 5 boxes of 12mm curtain brackets for Bilal Traders'
            }
            className="flex-1 min-w-0 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
          />
          <button
            type="button"
            disabled={isParsing || !transcript.trim()}
            onClick={() => void parseTranscriptWithAI(transcript)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            {isParsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
            Parse
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleSpeechRecognition}
            disabled={isParsing || isRecordingAudio}
            className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              isListening
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'bg-amber-600 text-white hover:bg-amber-700'
            } disabled:opacity-40`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            {isListening ? 'Stop Live' : 'Speak'}
          </button>

          <button
            type="button"
            onClick={() => void toggleAudioRecording()}
            disabled={isParsing || isListening}
            title="Fallback Gemini audio transcription for noisy environments"
            className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              isRecordingAudio
                ? 'bg-red-50 border-red-300 text-red-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            } disabled:opacity-40`}
          >
            <AudioWaveform className="w-4 h-4" />
            {isRecordingAudio ? 'Stop Clip' : 'Audio Clip'}
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-500">
          <span>Try:</span>
          {SAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => {
                setLang(sample.lang);
                setTranscript(sample.text);
              }}
              className="text-amber-700 hover:underline font-medium"
            >
              {sample.label}
            </button>
          ))}
        </div>

        {statusMessage && <span className="text-emerald-700 font-medium">{statusMessage}</span>}
        {errorMessage && <span className="text-red-700 font-medium">{errorMessage}</span>}
      </div>
    </div>
  );
};
