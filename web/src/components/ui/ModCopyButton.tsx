import { useEffect, useRef, useState } from 'react';
import { copyToClipboard } from '../../lib/clipboard';

interface ModCopyButtonProps {
  /** Visible label, e.g. "GUID". */
  label: string;
  /** Text placed on the clipboard. */
  text: string;
  ariaLabel: string;
  className?: string;
}

/** Row-level copy button with inline feedback; fixed min width keeps the table from shifting. */
export function ModCopyButton({ label, text, ariaLabel, className = '' }: ModCopyButtonProps) {
  const [hint, setHint] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const handleCopy = async () => {
    setHint((await copyToClipboard(text)) ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHint('idle'), 1500);
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={ariaLabel}
      className={`min-h-10 min-w-[6.75rem] px-3 border text-sm font-medium whitespace-nowrap transition-colors ${
        hint === 'failed'
          ? 'border-signal-critical/60 text-red-300'
          : 'border-white/20 text-gray-200 hover:border-copper-text hover:text-copper-text'
      } ${className}`}
    >
      <span aria-live="polite">
        {hint === 'copied' ? 'Copied' : hint === 'failed' ? 'Copy failed' : label}
      </span>
    </button>
  );
}
