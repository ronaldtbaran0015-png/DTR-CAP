import React, { useEffect, useState } from 'react';
import { Download, MonitorSmartphone, Share, WifiOff, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const checkStandalone = () =>
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;

    setIsInstalled(checkStandalone());

    const ua = window.navigator.userAgent.toLowerCase();
    const isIOSDevice =
      /iphone|ipad|ipod/.test(ua) ||
      (ua.includes('macintosh') && typeof document !== 'undefined' && 'ontouchend' in document);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const mql = window.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = () => setIsInstalled(checkStandalone());

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mql.addEventListener?.('change', handleDisplayChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mql.removeEventListener?.('change', handleDisplayChange);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export const PWAInstallButton: React.FC<{
  variant?: 'dark' | 'compact';
  fullWidth?: boolean;
  className?: string;
}> = ({ variant = 'dark', fullWidth = false, className = '' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  const baseClasses =
    variant === 'compact'
      ? 'no-print inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer'
      : 'no-print inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/50 bg-emerald-900/60 hover:bg-emerald-800/80 text-emerald-100 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer';

  const btnClasses = `${baseClasses} ${fullWidth ? 'w-full min-h-[42px] text-sm' : ''} ${className}`.trim();

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={btnClasses}
        title="Install CAPT.DTR as a standalone app or home screen shortcut"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{isIOS ? 'Add Shortcut' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 text-left">
          <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-950 border border-slate-800 p-5 sm:p-6 text-white shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-900/70 border border-emerald-700/60 flex items-center justify-center shrink-0">
                  {isIOS ? <Share className="w-4 h-4 text-emerald-300" /> : <MonitorSmartphone className="w-4 h-4 text-emerald-300" />}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {isIOS ? 'Install on iPhone / iPad' : 'Install CAPT.DTR App'}
                  </h3>
                  <p className="text-[11px] text-slate-400">Opens in standalone app mode</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-xs text-slate-300 list-decimal pl-4 leading-relaxed">
                <li>
                  Open this page directly in <strong className="text-white">Safari</strong>.
                </li>
                <li>
                  Tap the <strong className="text-white">Share</strong> icon in Safari’s toolbar.
                </li>
                <li>
                  Scroll down and tap <strong className="text-white">Add to Home Screen</strong>, then tap <strong className="text-white">Add</strong>.
                </li>
              </ol>
            ) : (
              <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
                <p>
                  <strong className="text-white">Android (Chrome / Edge):</strong> Tap the browser <strong className="text-white">⋮ menu</strong> and select <strong className="text-white">Install app</strong> or <strong className="text-white">Add to Home screen</strong>.
                </p>
                <p>
                  <strong className="text-white">Desktop (Chrome / Edge):</strong> Click the <strong className="text-white">Install icon</strong> in the right side of the address bar, or open the browser menu → <strong className="text-white">Cast, save, and share → Install CAPT.DTR</strong>.
                </p>
                <p className="text-[11px] text-emerald-300/90 bg-emerald-950/60 border border-emerald-800/70 rounded-lg p-2">
                  Note: If you are viewing inside an embedded preview frame, open the direct app URL in its own browser tab to trigger one-tap installation.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-xs font-semibold text-white cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="no-print fixed bottom-20 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-lg">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode — Cached view active</span>
    </div>
  );
};
