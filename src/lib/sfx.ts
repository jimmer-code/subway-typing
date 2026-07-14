"use client";

let audioCtx: AudioContext | null = null;
const buffers: Record<string, AudioBuffer> = {};
let volume = 0;
let initialized = false;

const SFX_FILES = ["hit", "miss", "arrival", "countdown", "finish", "door"];

export async function initAudio() {
  if (initialized) return;
  if (typeof window === "undefined") return;

  try {
    audioCtx = new AudioContext();
    initialized = true;

    // Play a silent buffer to unlock autoplay
    const silent = audioCtx.createBuffer(1, 1, 22050);
    const src = audioCtx.createBufferSource();
    src.buffer = silent;
    src.connect(audioCtx.destination);
    src.start(0);

    // Preload all SFX
    for (const name of SFX_FILES) {
      try {
        const resp = await fetch(`/sfx/${name}.mp3`);
        const arr = await resp.arrayBuffer();
        buffers[name] = await audioCtx.decodeAudioData(arr);
      } catch {
        // skip if file missing
      }
    }
  } catch {
    // Audio not available
  }
}

export function setVolume(v: number) {
  volume = v;
}

/** 总开关：false 时全局静音（音量 UI 隐藏期间强制关闭） */
export const SFX_ENABLED = false;

export function playSfx(name: string, volMultiplier = 1) {
  if (!SFX_ENABLED || !audioCtx || !buffers[name] || volume <= 0) return;

  try {
    const src = audioCtx.createBufferSource();
    src.buffer = buffers[name];

    const gain = audioCtx.createGain();
    gain.gain.value = volume * volMultiplier;

    src.connect(gain);
    gain.connect(audioCtx.destination);
    src.start(0);
  } catch {
    // ignore
  }
}

export function resumeAudio() {
  if (audioCtx?.state === "suspended") {
    audioCtx.resume();
  }
}
