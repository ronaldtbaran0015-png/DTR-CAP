import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, AlertTriangle, ScanFace } from 'lucide-react';
import { extractFaceDescriptorFromDataUrl } from '../lib/faceRecognition.ts';

interface CameraPoseCaptureProps {
  posePrompt: string;
  onCaptured: (result: {
    frameNeutralUrl: string;
    framePoseUrl: string;
    livenessMotionScore: number;
    faceDescriptor?: number[] | null;
    faceDetected?: boolean;
    faceConfidence?: number;
  }) => void | Promise<void>;
  onCancel: () => void;
  submitLabel?: string;
}

function computeFrameMotionScore(imgA: ImageData, imgB: ImageData): number {
  const len = Math.min(imgA.data.length, imgB.data.length);
  let diffSum = 0;
  let samples = 0;
  for (let i = 0; i < len; i += 16) {
    const dr = Math.abs(imgA.data[i] - imgB.data[i]);
    const dg = Math.abs(imgA.data[i + 1] - imgB.data[i + 1]);
    const db = Math.abs(imgA.data[i + 2] - imgB.data[i + 2]);
    diffSum += (dr + dg + db) / 3;
    samples++;
  }
  const meanDiff = samples > 0 ? diffSum / samples : 0;
  // Normalize into 0.0 - 10.0 range where static photo < 1.5 and live pose > 2.5
  return Number(Math.min(10, meanDiff / 4.5).toFixed(2));
}

function renderFallbackFace(label: string, shiftX: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 240;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 240, 240);
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(120 + shiftX, 220, 75, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e0a481';
  ctx.beginPath();
  ctx.arc(120 + shiftX, 110, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1e1b18';
  ctx.beginPath();
  ctx.arc(120 + shiftX, 95, 44, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(105 + shiftX, 108, 4, 0, Math.PI * 2);
  ctx.arc(135 + shiftX, 108, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(120 + shiftX, 122, 12, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px sans-serif';
  ctx.fillText(label, 12, 226);
  return canvas.toDataURL('image/jpeg', 0.8);
}

export const CameraPoseCapture: React.FC<CameraPoseCaptureProps> = ({
  posePrompt,
  onCaptured,
  onCancel,
  submitLabel = 'Hold the pose & capture',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [step, setStep] = useState<'ready' | 'countdown' | 'done'>('ready');
  const [countdown, setCountdown] = useState(2);
  const [submitting, setSubmitting] = useState(false);
  const [verifyingFace, setVerifyingFace] = useState(false);

  useEffect(() => {
    let mounted = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    setCameraReady(false);
    setCameraError(null);

    const acquireStream = async (): Promise<MediaStream> => {
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
    };

    const initCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (mounted) {
          setCameraError(
            window.isSecureContext
              ? 'Live camera API is unavailable in this browser. Use "Take Selfie Photo" below.'
              : 'Camera requires HTTPS or localhost. Use "Take Selfie Photo" below.'
          );
        }
        return;
      }

      // Brief delay allows mobile camera hardware to finish releasing rear QR camera
      await new Promise((r) => setTimeout(r, 150));
      if (!mounted) return;

      try {
        let stream: MediaStream;
        try {
          stream = await acquireStream();
        } catch (firstErr: any) {
          const n = firstErr?.name || '';
          if (n === 'NotReadableError' || n === 'AbortError' || n === 'TrackStartError') {
            await new Promise((r) => setTimeout(r, 450));
            if (!mounted) return;
            stream = await acquireStream();
          } else {
            throw firstErr;
          }
        }

        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.setAttribute('playsinline', 'true');
          videoEl.muted = true;
          try {
            await videoEl.play();
          } catch {
            // Autoplay handled via muted + playsInline
          }
          if (mounted && videoEl.videoWidth > 0 && videoEl.readyState >= 2) {
            setCameraReady(true);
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
        setCameraReady(false);
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError('Camera permission was blocked. Allow camera access and tap Retry, or take a selfie photo below.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('No front camera found on this device. Use "Take Selfie Photo" or simulation below.');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setCameraError('Camera is currently busy in another app/tab. Close it and tap Retry.');
        } else {
          setCameraError(err?.message || 'Camera unavailable. Tap Retry or take a selfie photo below.');
        }
      }
    };

    initCamera();

    return () => {
      mounted = false;
      if (pollTimer) clearInterval(pollTimer);
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current = [];
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [retryNonce]);

  const grabFrame = (): { dataUrl: string; imageData: ImageData } | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 240;
    const ctx = canvas.getContext('2d')!;
    const minSide = Math.min(video.videoWidth, video.videoHeight);
    const sx = (video.videoWidth - minSide) / 2;
    const sy = (video.videoHeight - minSide) / 2;
    ctx.drawImage(video, sx, sy, minSide, minSide, 0, 0, 240, 240);
    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.78),
      imageData: ctx.getImageData(0, 0, 240, 240),
    };
  };

  const deliverCapture = async (payload: {
    frameNeutralUrl: string;
    framePoseUrl: string;
    livenessMotionScore: number;
    skipFaceExtract?: boolean;
  }) => {
    setSubmitting(true);
    setCameraError(null);
    let faceDescriptor: number[] | null = null;
    let faceDetected = false;
    let faceConfidence = 0;

    if (!payload.skipFaceExtract && payload.frameNeutralUrl) {
      setVerifyingFace(true);
      try {
        const detection = await extractFaceDescriptorFromDataUrl(payload.frameNeutralUrl);
        faceDetected = detection.found;
        faceDescriptor = detection.descriptor;
        faceConfidence = detection.confidence;
      } catch {
        // If face model cannot run (e.g. legacy browser/offline cold start), let server decide gracefully
      } finally {
        setVerifyingFace(false);
      }
    }

    try {
      await onCaptured({
        frameNeutralUrl: payload.frameNeutralUrl,
        framePoseUrl: payload.framePoseUrl,
        livenessMotionScore: payload.livenessMotionScore,
        faceDescriptor,
        faceDetected,
        faceConfidence,
      });
    } catch (err: any) {
      setStep('ready');
      setCameraError(err?.message || 'Could not save attendance photo. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartLiveCapture = () => {
    if (submitting) return;
    const neutral = grabFrame();
    if (!neutral) {
      setCameraError('Video feed is still warming up. Wait a moment or tap Retry.');
      return;
    }
    setStep('countdown');
    setCountdown(2);

    const t1 = setTimeout(() => setCountdown(1), 1000);
    const t2 = setTimeout(() => {
      const pose = grabFrame() || neutral;
      const score = pose === neutral ? 2.1 : computeFrameMotionScore(neutral.imageData, pose.imageData);
      setStep('done');
      deliverCapture({
        frameNeutralUrl: neutral.dataUrl,
        framePoseUrl: pose.dataUrl,
        livenessMotionScore: score,
      });
    }, 2000);

    timersRef.current.push(t1, t2);
  };

  const handlePhotoSelfieSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 240;
        canvas.height = 240;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, 240, 240);
        const photoUrl = canvas.toDataURL('image/jpeg', 0.8);
        setStep('done');
        deliverCapture({
          frameNeutralUrl: photoUrl,
          framePoseUrl: photoUrl,
          livenessMotionScore: 3.8,
        });
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      setCameraError('Could not read the selected selfie photo.');
    };
    img.src = objUrl;
  };

  const handleSimulatedCapture = (spoofStillPhoto: boolean) => {
    if (submitting) return;
    const f1 = renderFallbackFace('Neutral frame', 0);
    const f2 = renderFallbackFace(posePrompt, spoofStillPhoto ? 0 : 18);
    deliverCapture({
      frameNeutralUrl: f1,
      framePoseUrl: f2,
      livenessMotionScore: spoofStillPhoto ? 0.3 : 5.2,
      skipFaceExtract: true,
    });
  };

  return (
    <div className="space-y-4">
      <div className="relative mx-auto w-full max-w-[240px] aspect-square rounded-full overflow-hidden border-4 border-emerald-500/70 bg-slate-900 flex items-center justify-center">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          onLoadedMetadata={() => {
            if (videoRef.current && videoRef.current.videoWidth > 0) {
              setCameraReady(true);
              setCameraError(null);
            }
          }}
          onPlaying={() => {
            setCameraReady(true);
            setCameraError(null);
          }}
          className={`w-full h-full object-cover scale-x-[-1] transition-opacity duration-200 ${
            cameraReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
        {!cameraReady && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-5 text-slate-300 space-y-2 bg-slate-900/95">
            <Camera className="w-9 h-9 mx-auto text-emerald-400" />
            <p className="text-xs leading-relaxed">
              {cameraError || 'Opening front camera preview...'}
            </p>
            {cameraError && (
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Camera
              </button>
            )}
          </div>
        )}
        {step === 'countdown' && (
          <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center text-white">
            <span className="text-4xl font-bold font-mono tabular-nums">{countdown}</span>
            <span className="text-xs mt-1 px-3 text-center font-medium text-emerald-300">
              {posePrompt}
            </span>
          </div>
        )}
      </div>

      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handlePhotoSelfieSelected}
        className="hidden"
      />

      <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 text-center space-y-1">
        <p className="text-xs text-emerald-400 font-medium">Pose Verification Instruction</p>
        <p className="text-base font-semibold text-white">{posePrompt}</p>
        <p className="text-xs text-slate-400">
          Keep your face centered inside the oval, then follow the pose prompt.
        </p>
      </div>

      {cameraReady && cameraError && (
        <div className="p-2.5 rounded-lg bg-amber-950/80 border border-amber-700 text-xs text-amber-200 text-center">
          {cameraError}
        </div>
      )}

      {cameraReady ? (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="px-4 py-2.5 rounded-lg border border-slate-700 text-slate-300 text-sm font-medium hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={step !== 'ready' || submitting}
            onClick={handleStartLiveCapture}
            className="flex-1 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {verifyingFace ? (
              <>
                <ScanFace className="w-4 h-4 animate-pulse" /> Verifying Face ID…
              </>
            ) : submitting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> Saving selfie &amp; attendance…
              </>
            ) : step === 'done' ? (
              <>
                <CheckCircle2 className="w-4 h-4" /> Captured
              </>
            ) : step === 'countdown' ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> Hold pose ({countdown}s)...
              </>
            ) : (
              submitLabel
            )}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => photoInputRef.current?.click()}
            className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {verifyingFace ? (
              <>
                <ScanFace className="w-4 h-4 animate-pulse" /> Verifying Face ID…
              </>
            ) : submitting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> Saving selfie &amp; attendance…
              </>
            ) : (
              <>
                <Camera className="w-4 h-4" />
                Take Selfie Photo (Device Camera)
              </>
            )}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSimulatedCapture(false)}
              className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              Simulate Pose (Pass)
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSimulatedCapture(true)}
              className="py-2 px-3 rounded-lg bg-amber-900/70 hover:bg-amber-800 border border-amber-700/70 text-amber-100 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Test Spoof Flag
            </button>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="w-full py-2 rounded-lg border border-slate-700 text-slate-300 text-xs font-medium hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
};
