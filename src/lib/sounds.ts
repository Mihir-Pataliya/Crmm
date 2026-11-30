// Reusable audio & tone generator for the CRM telephony system
const isBrowser = typeof window !== 'undefined';

// Real phone ringtone audio element (looping)
let ringtoneAudio: HTMLAudioElement | null = null;
let ringtoneOscFallback: ReturnType<typeof setTimeout> | null = null;
let ringtoneOscActive = false;

function getRingtoneAudio(): HTMLAudioElement | null {
  if (!isBrowser) return null;
  if (ringtoneAudio) return ringtoneAudio;
  try {
    // Bundled in public/ringtone.mp3 — no CDN dependency on inbound calls
    const audio = new Audio('/ringtone.mp3');
    audio.loop = true;
    audio.volume = 0.85;
    // If the local file fails to load, fall back to the CDN copy
    audio.onerror = () => {
      try {
        const fallback = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
        fallback.loop = true;
        fallback.volume = 0.85;
        ringtoneAudio = fallback;
      } catch {}
    };
    ringtoneAudio = audio;
    return audio;
  } catch {
    return null;
  }
}

class TelephonyToneEngine {
  private ctx: AudioContext | null = null;
  private ringbackInterval: any = null;
  private isRingback = false;

  private getContext(): AudioContext | null {
    if (!isBrowser) return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  startRingback() {
    this.stopRingback();
    const ctx = this.getContext();
    if (!ctx) return;
    this.isRingback = true;

    const playAUChirp = () => {
      if (!this.isRingback) return;
      try {
        const now = ctx.currentTime;
        // Standard Australian / British ringback tone: 400Hz + 450Hz
        // Cadence: 400ms on, 200ms off, 400ms on, 2000ms off
        const createTone = (startTime: number, duration: number) => {
          const osc1 = ctx.createOscillator();
          const osc2 = ctx.createOscillator();
          const gain = ctx.createGain();

          osc1.type = 'sine';
          osc2.type = 'sine';
          osc1.frequency.setValueAtTime(400, startTime);
          osc2.frequency.setValueAtTime(450, startTime);

          gain.gain.setValueAtTime(0.08, startTime);
          gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

          osc1.connect(gain);
          osc2.connect(gain);
          gain.connect(ctx.destination);

          osc1.start(startTime);
          osc2.start(startTime);
          osc1.stop(startTime + duration);
          osc2.stop(startTime + duration);
        };

        createTone(now, 0.4);
        createTone(now + 0.6, 0.4);
      } catch (e) {
        console.warn('[TelephonyToneEngine] Ringback error:', e);
      }
    };

    playAUChirp();
    this.ringbackInterval = setInterval(playAUChirp, 3000);
  }

  stopRingback() {
    this.isRingback = false;
    if (this.ringbackInterval) {
      clearInterval(this.ringbackInterval);
      this.ringbackInterval = null;
    }
  }

  startRingtone() {
    this.stopRingtone();
    const audio = getRingtoneAudio();
    if (audio) {
      audio.currentTime = 0;
      const playPromise = audio.play();
      if (playPromise) {
        playPromise.catch((err) => {
          // Autoplay blocked — fall back to oscillator chime
          console.warn('[TelephonyToneEngine] Audio ringtone blocked, using oscillator fallback:', err.message);
          this._startOscillatorRingtone();
        });
      }
    } else {
      this._startOscillatorRingtone();
    }
  }

  stopRingtone() {
    // Stop real audio
    if (ringtoneAudio) {
      try {
        ringtoneAudio.pause();
        ringtoneAudio.currentTime = 0;
      } catch {}
    }
    // Stop oscillator fallback
    ringtoneOscActive = false;
    if (ringtoneOscFallback) {
      clearInterval(ringtoneOscFallback);
      ringtoneOscFallback = null;
    }
  }

  // Oscillator-based fallback (used only when real audio is blocked)
  private _startOscillatorRingtone() {
    const ctx = this.getContext();
    if (!ctx) return;
    ringtoneOscActive = true;

    const playCadence = () => {
      if (!ringtoneOscActive) return;
      try {
        const now = ctx.currentTime;
        const notes = [740, 880, 1108];
        notes.forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const t = now + (i * 0.12);
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t);
          gain.gain.setValueAtTime(0.14, t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.3);
        });
      } catch (e) {
        console.warn('[TelephonyToneEngine] Oscillator ringtone error:', e);
      }
    };

    playCadence();
    ringtoneOscFallback = setInterval(playCadence, 2200) as any;
  }

  stopAll() {
    this.stopRingback();
    this.stopRingtone();
  }
}

export const toneEngine = new TelephonyToneEngine();


const createAudio = (src: string, loop = false, volume = 1.0): HTMLAudioElement | null => {
  if (!isBrowser) return null;
  try {
    const audio = new Audio(src);
    audio.loop = loop;
    audio.volume = volume;
    return audio;
  } catch {
    return null;
  }
};

export const Sounds: {
  messageSent: HTMLAudioElement | null;
  messageReceived: HTMLAudioElement | null;
} = {
  messageSent: null,
  messageReceived: null,
};

export const playSound = (sound: 'ringtone' | 'ringback' | 'messageSent' | 'messageReceived') => {
  if (!isBrowser) return;

  if (sound === 'ringback') {
    toneEngine.startRingback();
    return;
  }

  if (sound === 'ringtone') {
    toneEngine.startRingtone();
    return;
  }

  try {
    if (sound === 'messageSent') {
      if (!Sounds.messageSent) {
        Sounds.messageSent = createAudio('https://assets.mixkit.co/active_storage/sfx/2358/2358-preview.mp3', false, 0.5);
      }
      if (Sounds.messageSent) {
        Sounds.messageSent.currentTime = 0;
        Sounds.messageSent.play().catch(() => {});
      }
    } else if (sound === 'messageReceived') {
      if (!Sounds.messageReceived) {
        Sounds.messageReceived = createAudio('https://assets.mixkit.co/active_storage/sfx/2354/2354-preview.mp3', false, 0.6);
      }
      if (Sounds.messageReceived) {
        Sounds.messageReceived.currentTime = 0;
        Sounds.messageReceived.play().catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[Sounds] Error playing audio:', err);
  }
};

export const stopSound = (sound: 'ringtone' | 'ringback') => {
  if (sound === 'ringtone') {
    toneEngine.stopRingtone();
  } else if (sound === 'ringback') {
    toneEngine.stopRingback();
  }
};

export const stopAllSounds = () => {
  toneEngine.stopAll();
};

