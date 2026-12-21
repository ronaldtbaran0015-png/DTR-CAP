import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, ExternalLink, QrCode, X } from 'lucide-react';

export const SHARED_APP_URL = 'https://ais-pre-c654qzcc7oi3b6zildzzhs-156754432074.asia-east1.run.app/';

interface ShareAppModalProps {
  open: boolean;
  onClose: () => void;
  companyCode?: string;
}

export const ShareAppModal: React.FC<ShareAppModalProps> = ({ open, onClose, companyCode }) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    QRCode.toDataURL(SHARED_APP_URL, {
      errorCorrectionLevel: 'H',
      margin: 2,
      width: 320,
      color: {
        dark: '#0B1220',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = () => {
    navigator.clipboard?.writeText(SHARED_APP_URL).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = 'capt-dtr-app-qr.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-app-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <QrCode className="w-5 h-5 text-emerald-700 shrink-0" />
            <h2 id="share-app-modal-title" className="text-base font-bold text-slate-900 truncate">
              Share CAPT.DTR App
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 text-center">
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Scan this QR code with any phone or tablet camera to open CAPT.DTR directly. Employees can also install it to their home screen for quick access.
          </p>

          <div className="mx-auto w-56 h-56 sm:w-64 sm:h-64 p-3 rounded-2xl border-2 border-slate-200 bg-white flex items-center justify-center shadow-inner">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="QR code linking to CAPT.DTR app"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="text-xs text-slate-400">Generating QR code…</div>
            )}
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-left space-y-1">
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              App Link
            </div>
            <div className="font-mono text-xs text-slate-900 break-all select-all">
              {SHARED_APP_URL}
            </div>
            {companyCode && (
              <div className="pt-1.5 mt-1.5 border-t border-slate-200 text-[11px] text-slate-600">
                Share your Company Code separately:{' '}
                <span className="font-mono font-bold text-emerald-800">{companyCode}</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-semibold cursor-pointer"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Link Copied' : 'Copy Link'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!qrDataUrl}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-emerald-700" />
              Download QR
            </button>
          </div>

          <a
            href={SHARED_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:underline"
          >
            Open shared link <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
};
