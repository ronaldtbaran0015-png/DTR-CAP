import * as faceapi from '@vladmandic/face-api';

const MODEL_BASE_URL = '/models';

let loadPromise: Promise<void> | null = null;
let loaded = false;

export function areFaceModelsLoaded(): boolean {
  return loaded;
}

export async function loadFaceModels(): Promise<void> {
  if (loaded) return;
  if (!loadPromise) {
    loadPromise = (async () => {
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_BASE_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_BASE_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE_URL),
      ]);
      loaded = true;
    })().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}

const DETECTOR_OPTIONS = () =>
  new faceapi.TinyFaceDetectorOptions({
    inputSize: 320,
    scoreThreshold: 0.45,
  });

export interface FaceDetectionResult {
  found: boolean;
  multipleFaces: boolean;
  faceCount: number;
  descriptor: number[] | null;
  confidence: number;
  error?: string;
}

export async function detectSingleFaceDescriptorFromElement(
  el: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
): Promise<FaceDetectionResult> {
  await loadFaceModels();
  const detections = await faceapi
    .detectAllFaces(el, DETECTOR_OPTIONS())
    .withFaceLandmarks()
    .withFaceDescriptors();

  if (detections.length === 0) {
    return {
      found: false,
      multipleFaces: false,
      faceCount: 0,
      descriptor: null,
      confidence: 0,
      error: 'No face detected. Center your face inside the oval with good lighting.',
    };
  }

  if (detections.length > 1) {
    return {
      found: false,
      multipleFaces: true,
      faceCount: detections.length,
      descriptor: null,
      confidence: 0,
      error: 'Multiple faces detected. Only one person should be in front of the camera.',
    };
  }

  const d = detections[0];
  return {
    found: true,
    multipleFaces: false,
    faceCount: 1,
    descriptor: Array.from(d.descriptor).map((n) => Number(n.toFixed(6))),
    confidence: Number((d.detection.score * 100).toFixed(1)),
  };
}

export async function extractFaceDescriptorFromDataUrl(dataUrl: string): Promise<FaceDetectionResult> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode captured selfie image'));
    el.src = dataUrl;
  });
  return detectSingleFaceDescriptorFromElement(img);
}

export function averageFaceDescriptors(descriptors: number[][]): number[] {
  if (descriptors.length === 0) return [];
  const dim = descriptors[0].length;
  const avg = new Array<number>(dim).fill(0);
  for (const vec of descriptors) {
    for (let i = 0; i < dim; i++) {
      avg[i] += vec[i] || 0;
    }
  }
  for (let i = 0; i < dim; i++) {
    avg[i] = Number((avg[i] / descriptors.length).toFixed(6));
  }
  return avg;
}

export function computeFaceDistance(a: number[], b: number[]): number {
  if (!a || !b || a.length !== 128 || b.length !== 128) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function distanceToSimilarityPercent(distance: number): number {
  if (!Number.isFinite(distance)) return 0;
  // Map typical face-api euclidean distance: 0.0 -> 100%, 0.4 -> ~78%, 0.55 -> ~60%, 0.8 -> ~20%, >=1.0 -> 0%
  const score = Math.max(0, Math.min(100, (1 - Math.max(0, distance - 0.15) / 0.85) * 100));
  return Math.round(score);
}
