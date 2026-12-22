import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Loader2, RefreshCw, ScanFace, ShieldCheck, SwitchCamera, Upload, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import {
  averageFaceDescriptors,
  detectSingleFaceDescriptorFromElement,
  extractFaceDescriptorFromDataUrl,
  loadFaceModels,
} from '../lib/faceRecognition.ts';

interface FaceEnrollmentModalProps {
  open: boolean;
  onClose: () => void;
  onEnrolled?: (result: { facePhotoUrl: string; enrolledAt: string }) => void;
  onLocalCapture?: (result: { descriptor: number[]; photoUrl: string }) => void;
  targetEmployeeId?: string;
  targetEmployeeName?: string;
  isReEnroll?: boolean;
  defaultFacingMode?: 'user' | 'environment';
}

const SAMPLE_PROMPTS = [
  { step: 1, label: 'Look straight ahead', hint: 'Keep your face centered with even lighting.' },
  { step: 2, label: 'Turn slightly left', hint: 'Just a gentle 10–15° turn so we learn your profile.' },
  { step: 3, label: 'Turn slightly right', hint: 'Final scan — relax and look natural.' },
];

export const FaceEnrollmentModal: React.FC<FaceEnrollmentModalProps> = ({
  open,
  onClose,
  onEnrolled,
  onLocalCapture,
  targetEmployeeId,
  targetEmployeeName,
  isReEnroll = false,
  defaultFacingMode = 'user',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [modelState, setModelState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>(defaultFacingMode);
  const [retryNonce, setRetryNonce] = useState(0);

  const [samples, setSamples] = useState<number[][]>([]);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    setSamples([]);
    setPreviewPhoto(null);
    setFeedback(null);
    setError(null);
    setCameraError(null);
    setCameraReady(false);
    setFacingMode(defaultFacingMode);
    setModelState('loading');

    loadFaceModels()
      .then(() => {
        if (mounted) setModelState('ready');
      })
      .catch(() => {
        if (mounted) {
          setModelState('error');
          setError('Could not load Face ID models. Check your connection and try again.');
        }
      });

    return () => {
      mounted = false;
    };
  }, [open, defaultFacingMode]);

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const initCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (mounted) {
          setCameraError(
            window.isSecureContext
              ? 'Live camera unavailable. You can upload a clear portrait photo below.'
              : 'Camera requires HTTPS. Use photo upload below.'
          );
        }
        return;
      }

      setCameraReady(false);
      setCameraError(null);
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { exact: facingMode }, width: { ideal: 480 }, height: { ideal: 480 } },
            audio: false,
          });
        } catch {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: { ideal: facingMode }, width: { ideal: 480 }, height: { ideal: 480 } },
              audio: false,
            });
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          }
        }

        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.setAttribute('playsinline', 'true');
          videoRef.current.muted = true;
          try {
            await videoRef.current.play();
          } catch {
            // handled via muted + playsInline
          }
          pollTimer = setInterval(() => {
            if (!mounted || !videoRef.current) return;
            if (videoRef.current.videoWidth > 0 && videoRef.current.readyState >= 2) {
              setCameraReady(true);
              setCameraError(null);
              if (pollTimer) {
                clearInterval(pollTimer);
                pollTimer = null;
              }
            }
          }, 200);
        }
      } catch (err: any) {
        if (!mounted) return;
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError('Camera access blocked. Allow camera permissions or upload a clear selfie below.');
        } else {
          setCameraError('No live camera available. Upload a clear front-facing photo below.');
        }
      }
    };

    initCamera();

    return () => {
      mounted = false;
      if (pollTimer) clearInterval(pollTimer);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [open, facingMode, retryNonce]);

  if (!open) return null;

  const captureSquareFromVideo = (): string | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const minSide = Math.min(video.videoWidth, video.videoHeight);
    const sx = (video.videoWidth - minSide) / 2;
    const sy = (video.videoHeight - minSide) / 2;
    ctx.drawImage(video, sx, sy, minSide, minSide, 0, 0, 320, 320);
    return canvas.toDataURL('image/jpeg', 0.85);
  };

  const commitEnrollment = async (descriptor: number[], photoUrl: string) => {
    if (onLocalCapture) {
      onLocalCapture({ descriptor, photoUrl });
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    setFeedback('Saving encrypted Face ID profile…');
    try {
      const endpoint = targetEmployeeId
        ? `/api/employees/${encodeURIComponent(targetEmployeeId)}/face-enroll`
        : '/api/employee/me/face-enroll';
      const res = await apiFetch<{ facePhotoUrl: string; enrolledAt: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ descriptor, photoUrl }),
      });
      onEnrolled?.(res);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to save Face ID registration.');
      setFeedback(null);
    } finally {
      setSaving(false);
    }
  };

  const handleCaptureSample = async () => {
    if (busy || saving || modelState !== 'ready' || !videoRef.current) return;
    setBusy(true);
    setError(null);
    setFeedback('Analyzing face…');
    try {
      const result = await detectSingleFaceDescriptorFromElement(videoRef.current);
      if (!result.found || !result.descriptor) {
        setError(result.error || 'No face detected. Try again with better lighting.');
        setFeedback(null);
        return;
      }

      const photo = previewPhoto || captureSquareFromVideo();
      if (photo && !previewPhoto) setPreviewPhoto(photo);

      const nextSamples = [...samples, result.descriptor];
      setSamples(nextSamples);

      if (nextSamples.length >= 3) {
        const averaged = averageFaceDescriptors(nextSamples);
        const finalPhoto = photo || captureSquareFromVideo() || '';
        await commitEnrollment(averaged, finalPhoto);
      } else {
        setFeedback(`Scan ${nextSamples.length}/3 captured (${result.confidence}% clarity)! Now follow the next prompt.`);
      }
    } catch (err: any) {
      setError(err?.message || 'Face scan failed. Please try again.');
      setFeedback(null);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || modelState !== 'ready') return;
    setBusy(true);
    setError(null);
    setFeedback('Analyzing uploaded photo…');

    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not read the selected image file.'));
        el.src = objUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 320;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to process image.');
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, 320, 320);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);

      const result = await extractFaceDescriptorFromDataUrl(dataUrl);
      if (!result.found || !result.descriptor) {
        setError(result.error || 'No clear single face found in this photo.');
        setFeedback(null);
        return;
      }

      setPreviewPhoto(dataUrl);
      setSamples([result.descriptor, result.descriptor, result.descriptor]);
      await commitEnrollment(result.descriptor, dataUrl);
    } catch (err: any) {
      setError(err?.message || 'Could not analyze uploaded photo.');
      setFeedback(null);
    } finally {
      URL.revokeObjectURL(objUrl);
      setBusy(false);
    }
  };

  const currentPrompt = SAMPLE_PROMPTS[Math.min(samples.length, SAMPLE_PROMPTS.length - 1)];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-md bg-slate-900 text-white rounded-2xl border border-slate-700/80 shadow-2xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <ScanFace className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold truncate">
                {isReEnroll ? 'Re-enroll Face ID' : 'Register Face ID'}
              </h3>
              <p className="text-xs text-slate-400 truncate">
                {targetEmployeeName ? `For ${targetEmployeeName}` : 'Verify your identity on every clock-in selfie'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer disabled:opacity-40"
            aria-label="Close Face ID enrollment"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Progress indicator */}
          <div className="grid grid-cols-3 gap-2">
            {SAMPLE_PROMPTS.map((p, idx) => {
              const done = samples.length > idx;
              const active = samples.length === idx;
              return (
                <div
                  key={p.step}
                  className={`h-1.5 rounded-full transition-colors ${
                    done ? 'bg-emerald-400' : active ? 'bg-emerald-500/40' : 'bg-slate-700'
                  }`}
                />
              );
            })}
          </div>

          {/* Camera Oval */}
          <div className="relative mx-auto w-full max-w-[240px] aspect-square rounded-full overflow-hidden border-4 border-emerald-500/70 bg-slate-950 flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onPlaying={() => {
                setCameraReady(true);
                setCameraError(null);
              }}
              className={`w-full h-full object-cover transition-opacity duration-200 ${
                facingMode === 'user' ? 'scale-x-[-1]' : ''
              } ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
            />
            {!cameraReady && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-5 text-slate-300 space-y-2 bg-slate-950/95">
                {previewPhoto ? (
                  <img src={previewPhoto} alt="Face preview" className="w-full h-full object-cover" />
                ) : (
                  <>
                    <Camera className="w-8 h-8 text-emerald-400" />
                    <p className="text-xs leading-relaxed">
                      {cameraError || `Starting ${facingMode === 'user' ? 'front' : 'back'} camera…`}
                    </p>
                    {cameraError && (
                      <button
                        type="button"
                        onClick={() => setRetryNonce((n) => n + 1)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Retry
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {(modelState === 'loading' || busy || saving) && (
              <div className="absolute inset-0 bg-slate-950/60 flex flex-col items-center justify-center gap-2 text-emerald-300">
                <Loader2 className="w-7 h-7 animate-spin" />
                <span className="text-xs font-medium px-3 text-center">
                  {modelState === 'loading' ? 'Loading Face ID engine…' : saving ? 'Saving Face ID…' : 'Scanning face…'}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              disabled={busy || saving}
              onClick={() => setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-50"
            >
              <SwitchCamera className="w-3.5 h-3.5 text-emerald-400" />
              {facingMode === 'user' ? 'Front Camera · Switch to Back' : 'Back Camera · Switch to Front'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 text-center space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Scan {Math.min(samples.length + 1, 3)} of 3 · {currentPrompt.label}
            </div>
            <p className="text-xs text-slate-300">{currentPrompt.hint}</p>
          </div>

          {feedback && !error && (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-950/70 border border-emerald-700/60 px-3.5 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{feedback}</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-red-950/70 border border-red-700/60 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture={facingMode}
            onChange={handleUploadPhoto}
            className="hidden"
          />

          <div className="space-y-2 pt-1">
            {cameraReady && (
              <button
                type="button"
                disabled={modelState !== 'ready' || busy || saving}
                onClick={handleCaptureSample}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <ScanFace className="w-4 h-4" />
                {samples.length === 0 ? 'Capture Scan 1 of 3' : samples.length === 1 ? 'Capture Scan 2 of 3' : 'Capture Final Scan (3/3)'}
              </button>
            )}

            <button
              type="button"
              disabled={modelState !== 'ready' || busy || saving}
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-2.5 px-4 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 disabled:opacity-50 text-slate-200 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {cameraReady ? 'Or upload a clear portrait photo' : 'Take / Upload Clear Face Photo'}
            </button>
          </div>

          <div className="flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed pt-1">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <span>
              Your face template is converted into a 128-number mathematical signature and matched securely on the server whenever you clock in or out.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
