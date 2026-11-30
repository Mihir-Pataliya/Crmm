import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Play, Pause, Download, Volume2, VolumeX, AlertCircle, Loader2 } from 'lucide-react';
import { getBackendUrl } from '../../lib/backendUrl';
import { auth } from '../../lib/firebase';

// ─── Waveform Animation Visualizer ──────────────────────────────────────────
function WaveformVisualizer({ isPlaying }: { isPlaying: boolean }) {
  const bars = Array.from({ length: 28 });
  return (
    <div className="flex items-end gap-[3px] h-10 px-2 overflow-hidden select-none">
      {bars.map((_, i) => {
        const angle = (i / 28) * Math.PI;
        const baseHeight = Math.floor(Math.sin(angle) * 20) + 6;
        return (
          <div
            key={i}
            className="w-[3px] bg-gradient-to-t from-orange-600 via-orange-500 to-amber-400 rounded-full wave-bar shadow-[0_0_6px_rgba(249,115,22,0.4)]"
            style={{
              height: `${baseHeight}px`,
              animation: isPlaying ? 'activeWave 1.2s ease-in-out infinite' : 'none',
              animationDelay: `${i * 0.04}s`,
              transformOrigin: 'bottom',
            }}
          />
        );
      })}
    </div>
  );
}

// ─── Premium Call Recording Player ──────────────────────────────────────────
export const CallRecordingPlayer = React.memo(function CallRecordingPlayer({ 
  url, 
  fallbackDuration = 0 
}: { 
  url: string; 
  fallbackDuration?: number; 
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(fallbackDuration || 0);
  const [speed, setSpeed] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  // /recording-stream is Firebase-auth gated now; <audio> can't send headers,
  // so attach the ID token as the idToken query param (allowed by server/security.js).
  const [idToken, setIdToken] = useState<string>('');
  const tokenMintedAtRef = useRef<number>(0);

  // Firebase ID tokens expire after ~1h, so a long-open tab silently 401s on
  // /recording-stream. mintToken(force) mints (optionally force-refreshing) and
  // records when it did.
  const mintToken = useCallback(async (force: boolean): Promise<string | null> => {
    const t = await auth.currentUser?.getIdToken(force).catch(() => null);
    if (t) {
      tokenMintedAtRef.current = Date.now();
      setIdToken(t);
    }
    return t || null;
  }, []);

  // Mint once on mount …
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const t = await auth.currentUser?.getIdToken().catch(() => null);
      if (!cancelled && t) {
        tokenMintedAtRef.current = Date.now();
        setIdToken(t);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // … and proactively refresh every 50 minutes so long-open tabs stay valid.
  useEffect(() => {
    const iv = setInterval(() => {
      if (auth.currentUser && Date.now() - tokenMintedAtRef.current >= 50 * 60 * 1000) {
        mintToken(true).catch(() => {});
      }
    }, 60 * 1000);
    return () => clearInterval(iv);
  }, [mintToken]);

  useEffect(() => {
    if (fallbackDuration && (!duration || isNaN(duration) || duration <= 0)) {
      setDuration(fallbackDuration);
    }
  }, [fallbackDuration]);

  // Securely proxy Twilio recording streams through our canonical authenticated backend
  const buildAudioSrc = useCallback((token: string) => {
    if (!url) return '';
    const backendUrl = getBackendUrl();
    const trimmed = typeof url === 'string' ? url.trim() : '';
    const authed = (base: string) => {
      if (!token || base.includes('idToken=')) return base;
      const sep = base.includes('?') ? '&' : '?';
      return `${base}${sep}idToken=${encodeURIComponent(token)}`;
    };
    // If it's a raw Twilio recording SID (e.g. RE...)
    if (trimmed.startsWith('RE')) {
      return authed(`${backendUrl}/api/twilio/recording-stream?sid=${encodeURIComponent(trimmed)}`);
    }
    // If it's a full Twilio API url
    if (trimmed.includes('api.twilio.com') || trimmed.includes('twilio.com')) {
      const cleanUrl = trimmed.endsWith('.mp3') ? trimmed : `${trimmed}.mp3`;
      return authed(`${backendUrl}/api/twilio/recording-stream?url=${encodeURIComponent(cleanUrl)}`);
    }
    // If it's already a recording-stream endpoint
    if (trimmed.includes('/api/twilio/recording-stream')) {
      const pathAndQuery = trimmed.substring(trimmed.indexOf('/api/twilio/recording-stream'));
      return authed(`${backendUrl}${pathAndQuery}`);
    }
    return trimmed;
  }, [url]);

  const audioSrc = useMemo(() => buildAudioSrc(idToken), [buildAudioSrc, idToken]);

  // Clean up blob URL on change or unmount
  useEffect(() => {
    return () => {
      if (blobUrl) {
        try { URL.revokeObjectURL(blobUrl); } catch {}
      }
    };
  }, [blobUrl]);

  // Fallback to fetch as blob (bypasses Android WebView CORP/Range media driver quirks)
  const loadBlobAudio = async (shouldPlay = false) => {
    const activeToken = idToken || (await mintToken(false).catch(() => '')) || '';
    const targetSrc = audioSrc || buildAudioSrc(activeToken);
    if (!targetSrc) return;
    try {
      setIsLoading(true);
      setLoadError(false);
      let res = await fetch(targetSrc, { mode: 'cors' });
      if (res.status === 401) {
        console.warn('[CallRecordingPlayer] 401 on recording stream — refreshing ID token and retrying once');
        const fresh = await mintToken(true).catch(() => null);
        if (fresh) {
          const retrySrc = buildAudioSrc(fresh);
          if (retrySrc && retrySrc !== targetSrc) {
            res = await fetch(retrySrc, { mode: 'cors' });
          }
        }
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const bUrl = URL.createObjectURL(blob);
      setBlobUrl(bUrl);
      setLoadError(false);
      if (audioRef.current) {
        audioRef.current.src = bUrl;
        audioRef.current.load();
        if (shouldPlay) {
          try {
            await audioRef.current.play();
            setIsPlaying(true);
          } catch (pErr: any) {
            console.warn('[CallRecordingPlayer] Play prevented by browser:', pErr?.message);
          }
        }
      }
      setIsLoading(false);
    } catch (err: any) {
      console.warn('Blob audio load failed:', err?.message);
      setIsLoading(false);
      setLoadError(true);
    }
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    setLoadError(false);
    setIsLoading(false);

    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onLoadedMetadata = () => {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      } else if (fallbackDuration) {
        setDuration(fallbackDuration);
      }
      setIsLoading(false);
      setLoadError(false);
    };
    const onCanPlay = () => {
      setIsLoading(false);
      setLoadError(false);
    };
    const onEnded = () => setIsPlaying(false);
    const onError = () => {
      setIsLoading(false);
      // Attempt blob fallback before giving up
      if (!blobUrl) {
        loadBlobAudio(false);
      } else {
        setLoadError(true);
      }
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    if (audio.readyState >= 1) {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      } else if (fallbackDuration) {
        setDuration(fallbackDuration);
      }
      setIsLoading(false);
      setLoadError(false);
    }

    // Reset player on URL change
    setIsPlaying(false);
    setCurrentTime(0);

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [audioSrc, blobUrl, fallbackDuration]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      setLoadError(false);
      setIsLoading(true);
      const playPromise = audioRef.current.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            setIsPlaying(true);
            setIsLoading(false);
            setLoadError(false);
          })
          .catch(err => {
            console.warn('Audio playback error, attempting blob fallback:', err.message);
            loadBlobAudio(true);
          });
      }
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    setCurrentTime(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
  };

  const handleSpeedChange = () => {
    let nextSpeed: number;
    if (speed === 1) nextSpeed = 1.25;
    else if (speed === 1.25) nextSpeed = 1.5;
    else if (speed === 1.5) nextSpeed = 2;
    else if (speed === 2) nextSpeed = 0.75;
    else nextSpeed = 1;

    setSpeed(nextSpeed);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
  };

  const toggleMute = () => {
    if (!audioRef.current) return;
    audioRef.current.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const formatTime = (sec: number) => {
    if (isNaN(sec) || !isFinite(sec)) return '00:00';
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  if (!url) return null;

  return (
    <div className="bg-slate-900 text-white p-3 sm:p-3.5 rounded-2xl flex flex-col gap-2.5 border border-slate-800 shadow-xl w-full">
      <audio ref={audioRef} src={blobUrl || (idToken ? audioSrc : undefined)} preload="metadata" crossOrigin="anonymous" />
      
      {/* Top Controls Row */}
      <div className="flex items-center justify-between gap-2 w-full">
        <div className="flex items-center gap-2.5">
          <button
            onClick={togglePlay}
            disabled={isLoading && !isPlaying}
            className="w-9 h-9 rounded-xl bg-orange-500 hover:bg-orange-600 active:scale-95 text-white flex items-center justify-center transition-all shadow-md shadow-orange-500/25 disabled:opacity-50 shrink-0"
            title={isPlaying ? 'Pause Recording' : 'Play Recording'}
          >
            {isLoading && !isPlaying ? (
              <Loader2 size={16} className="animate-spin text-white" />
            ) : isPlaying ? (
              <Pause size={16} fill="white" />
            ) : (
              <Play size={16} fill="white" className="ml-0.5" />
            )}
          </button>
          
          <div className="text-xs font-mono text-slate-300 select-none">
            {formatTime(currentTime)} / {formatTime(duration || fallbackDuration || 0)}
          </div>
        </div>

        {/* Waveform Animation (Desktop / Tablets) */}
        <div className="hidden md:flex flex-1 justify-center">
          <WaveformVisualizer isPlaying={isPlaying} />
        </div>

        {/* Controls: Mute, Speed & Download */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={toggleMute}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? <VolumeX size={14} className="text-rose-400" /> : <Volume2 size={14} />}
          </button>

          <button
            onClick={handleSpeedChange}
            className="px-2 py-1 text-[11px] font-bold bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-orange-400 select-none transition-colors"
            title="Playback speed"
          >
            {speed}x
          </button>

          <a
            href={blobUrl || audioSrc}
            download="call_recording.mp3"
            target="_blank"
            rel="noreferrer"
            className="p-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-slate-300 hover:text-white transition-colors flex items-center gap-1 text-[11px] font-medium"
            title="Download MP3 Recording"
          >
            <Download size={13} />
            <span className="hidden sm:inline text-[10px]">MP3</span>
          </a>
        </div>
      </div>

      {/* Progress Slider Row */}
      <div className="w-full flex items-center gap-2">
        <input
          type="range"
          min={0}
          max={duration || fallbackDuration || 100}
          step={0.1}
          value={currentTime}
          onChange={handleSeek}
          className="flex-1 accent-orange-500 h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer w-full"
        />
      </div>

      {/* Error & Retry banner */}
      {loadError && (
        <div className="flex items-center gap-1.5 text-[11px] text-rose-400 bg-rose-950/40 px-3 py-1.5 rounded-xl border border-rose-900/50">
          <AlertCircle size={13} className="shrink-0" />
          <span>Audio stream error.</span>
          <button
            onClick={() => loadBlobAudio(true)}
            className="text-orange-400 underline hover:text-orange-300 ml-1 font-bold cursor-pointer"
          >
            Tap to Retry Audio Fetch
          </button>
        </div>
      )}
    </div>
  );
});
