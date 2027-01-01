import { AlertTriangle } from 'lucide-react';

interface StatusStateProps {
  type: 'loading' | 'error' | 'empty';
  message?: string;
  details?: string;
  onAction?: () => void;
  actionText?: string;
  retryCount?: number;
}

export function StatusState({ type, message, details, onAction, actionText, retryCount }: StatusStateProps) {
  const getIcon = () => {
    switch (type) {
      case 'error': return (
        <div className="text-6xl mb-6">
          <div className="w-24 h-24 border-2 border-signal-critical/40 flex items-center justify-center bg-[#172635]">
            <span className="text-signal-critical text-4xl font-bold">!</span>
          </div>
        </div>
      );
      case 'empty': return (
        <div className="text-6xl mb-6">
          <div className="w-24 h-24 border-2 border-signal-warning/40 flex items-center justify-center bg-[#172635]">
            <span className="text-signal-warning text-4xl font-bold">Ø</span>
          </div>
        </div>
      );
    }
  };

  if (type === 'loading') {
    return (
      <div role="status" className="w-full min-h-[80vh]">
        <p className="sr-only">Loading</p>
        {retryCount != null && retryCount > 0 && (
          <p className="mb-4 flex items-center gap-2 text-sm text-signal-critical">
            <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
            Connection lost. Retrying ({retryCount}/3)…
          </p>
        )}
        {/* Page outline: heading, controls, rows — lighter than a full-screen message. */}
        <div className="animate-pulse space-y-6" aria-hidden="true">
          <div className="space-y-3">
            <div className="h-9 w-64 max-w-full bg-white/10" />
            <div className="h-4 w-96 max-w-full bg-white/10" />
          </div>
          <div className="h-[46px] w-full bg-white/5" />
          <div className="border border-white/10 bg-surface-card">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex items-center gap-4 border-b border-white/5 px-4 py-4">
                <div className="h-8 w-8 shrink-0 bg-white/10" />
                <div className="h-4 w-1/2 bg-white/10" />
                <div className="ml-auto h-4 w-16 bg-white/10" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const signalColor = {
    error: 'text-signal-critical',
    empty: 'text-signal-warning'
  };

  return (
    <div className={`
      flex flex-col items-center justify-center min-h-[80vh] w-full
      bg-[#101923] border border-white/5 px-4 py-16 text-center
    `}>
      <div className="mb-8">
        {getIcon()}
      </div>
      <h3 className={`text-3xl font-black ${signalColor[type]} mb-4`}>
        {message || (type === 'error' ? 'Could not load data' : 'Nothing found')}
      </h3>
      {details && (
        <p className="text-signal-neutral max-w-md mx-auto mb-10 text-sm font-medium text-center">
          {details}
        </p>
      )}
      {onAction && actionText && (
        <button
          onClick={onAction}
          className={`
            px-8 py-4 bg-tactical-orange text-black
            hover:bg-white transition-all font-medium text-sm
          `}
        >
          {actionText}
        </button>
      )}
    </div>
  );
}
