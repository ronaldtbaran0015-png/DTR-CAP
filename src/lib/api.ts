import { useEffect, useState } from 'react';
import type { AuthUser } from '../types/dtr.ts';

const SESSION_STORAGE_KEY = 'capt_dtr_session_token';
const MODE_STORAGE_KEY = 'capt_dtr_workspace_mode';

function readStoredToken(): string | null {
  try {
    return localStorage.getItem(SESSION_STORAGE_KEY) || sessionStorage.getItem(SESSION_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

let memorySessionToken: string | null = readStoredToken();

export function setMemorySessionToken(token: string | null) {
  memorySessionToken = token;
  try {
    if (token) {
      localStorage.setItem(SESSION_STORAGE_KEY, token);
      sessionStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors in private iframes
  }
}

export function getMemorySessionToken(): string | null {
  if (!memorySessionToken) {
    memorySessionToken = readStoredToken();
  }
  return memorySessionToken;
}

export function setSavedWorkspaceMode(mode: string | null) {
  try {
    if (mode) localStorage.setItem(MODE_STORAGE_KEY, mode);
    else localStorage.removeItem(MODE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function getSavedWorkspaceMode(): string | null {
  try {
    return localStorage.getItem(MODE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function friendlyNonJsonMessage(status: number, ok: boolean, bodyText: string): string {
  const looksLikeHtml = /^\s*(<!doctype|<html)/i.test(bodyText);
  if (looksLikeHtml) {
    return ok
      ? 'The server returned a web page instead of data (it may be restarting). Please wait a moment and try again.'
      : `Server is temporarily unavailable (${status}). Please wait a moment and try again.`;
  }
  return ok ? 'Received an invalid response from the server. Please try again.' : `Request failed (${status})`;
}

export async function apiFetch<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { cache: init.cache ?? 'no-store', ...init, headers });
  const rawText = await res.text();
  const contentType = res.headers.get('content-type') || '';
  const isJsonLike = contentType.includes('application/json') || /^\s*[{[]/.test(rawText);

  let parsed: any = null;
  let parseFailed = false;
  if (rawText && isJsonLike) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parseFailed = true;
    }
  }

  if (!res.ok) {
    const errMsg = parsed?.error || friendlyNonJsonMessage(res.status, false, rawText);
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  if (!rawText) {
    return {} as T;
  }

  if (parseFailed || !isJsonLike) {
    throw new Error(friendlyNonJsonMessage(res.status, true, rawText));
  }

  return parsed as T;
}

export function getDeviceFingerprint(): { fingerprint: string; label: string; platform: string } {
  const ua = navigator.userAgent;
  let browser = 'Browser';
  if (ua.includes('Chrome') && !ua.includes('Edg')) browser = 'Chrome';
  else if (ua.includes('Safari') && !ua.includes('Chrome')) browser = 'Safari';
  else if (ua.includes('Firefox')) browser = 'Firefox';
  else if (ua.includes('Edg')) browser = 'Edge';

  let os = 'Desktop';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad/i.test(ua)) os = 'iOS';
  else if (/Mac/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  const isMobileOs = os === 'Android' || os === 'iOS';
  const w = Math.max(1, screen.width || 0);
  const h = Math.max(1, screen.height || 0);
  const normScreen = isMobileOs
    ? `${Math.min(w, h)}x${Math.max(w, h)}`
    : `${Math.max(w, h)}x${Math.min(w, h)}`;

  const storageKey = `capt_dtr_device_fp_${os.toLowerCase()}_${browser.toLowerCase()}`;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored && stored.startsWith('fp-')) {
      return {
        fingerprint: stored,
        label: `${os} · ${browser}`,
        platform: os,
      };
    }
  } catch {
    // ignore storage errors
  }

  const raw = `${os}|${browser}|${navigator.language}|${normScreen}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
  }
  const fingerprint = `fp-${os.toLowerCase()}-${hash.toString(16)}`;
  try {
    localStorage.setItem(storageKey, fingerprint);
  } catch {
    // ignore storage errors
  }
  return {
    fingerprint,
    label: `${os} · ${browser}`,
    platform: os,
  };
}

export function useServerClock() {
  const [offsetMs, setOffsetMs] = useState(0);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const t0 = Date.now();
        const r = await fetch('/api/time', { cache: 'no-store' });
        const ct = r.headers.get('content-type') || '';
        const data = r.ok && ct.includes('application/json') ? await r.json() : null;
        const t1 = Date.now();
        if (!active || !data?.epochMs) return;
        const rtt = (t1 - t0) / 2;
        setOffsetMs(data.epochMs + rtt - t1);
      } catch {
        // fallback to local clock offset
      }
    };
    sync();
    const syncTimer = setInterval(sync, 60000);
    const tickTimer = setInterval(() => {
      setNow(new Date(Date.now() + offsetMs));
    }, 1000);
    return () => {
      active = false;
      clearInterval(syncTimer);
      clearInterval(tickTimer);
    };
  }, [offsetMs]);

  return now;
}

export function useRealtimeSocket(onEvent: (event: { type: string; payload: any; companyId?: string | null }) => void) {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(wsUrl);
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!closed) reconnectTimer = setTimeout(connect, 3000);
      };
      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data);
          onEvent(parsed);
        } catch {
          // ignore malformed messages
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [onEvent]);

  return connected;
}

