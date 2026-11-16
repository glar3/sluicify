import { useCallback, useEffect, useRef, useState } from "react";
import { clipById } from "./script.js";

// The narrator: plays pre-made clips from /narration/<active voice>/<id>.mp3
// and always exposes the line's text as a caption, so everything works with
// sound off, a missing file or a screen reader.
//
// The tour calls play() on every step. Browsers refuse sound before the first
// click on the page (a tour opened from a link); then `blocked` is true and the
// next play() from a click starts it.

const MUTE_KEY = "sluicify:narrator-muted";
const SPEED_KEY = "sluicify:narrator-speed";

let voice; // Promise<string | null>, the active voice id, fetched once
const loadVoice = () =>
  (voice ??= fetch("/narration/voices.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (typeof j?.active === "string" ? j.active : null))
    .catch(() => null));

let shared; // one audio element for the whole app, so two lines never overlap
const audioEl = () => (shared ??= new Audio());

// The waveform's analyser. createMediaElementSource works once per element, so
// the graph is built once for the shared element and kept. It waits for the
// first click: a context made before that starts suspended and would silence
// the element it is attached to.
let graph; // undefined: not tried yet; null: unsupported; { ctx, analyser }
function audioGraph() {
  if (graph !== undefined) return graph;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return null;
  try {
    const ctx = new (window.AudioContext ?? window.webkitAudioContext)();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.75;
    ctx.createMediaElementSource(audioEl()).connect(analyser);
    analyser.connect(ctx.destination);
    graph = { ctx, analyser };
  } catch {
    graph = null; // no Web Audio: the bar shows progress instead of a live wave
  }
  return graph;
}

function read(key, parse, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : parse(v);
  } catch {
    return fallback;
  }
}
function write(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage blocked: it just won't be remembered
  }
}
const readSpeed = () => read(SPEED_KEY, (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null), null);

export function useNarrator(prefs) {
  const enabled = prefs?.narrator !== false;
  const volume = prefs?.narratorVolume ?? 0.8;
  const [speedPick, setSpeedPick] = useState(readSpeed); // chosen in the tour's bar; null follows settings
  const speed = speedPick ?? prefs?.narratorSpeed ?? 1;

  const [currentId, setCurrentId] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [muted, setMutedState] = useState(() => read(MUTE_KEY, (v) => v === "1", false));
  const [analyser, setAnalyser] = useState(() => graph?.analyser ?? null);
  const [voiceId, setVoiceId] = useState(null);
  const seq = useRef(0); // the latest play() wins; older ones give up

  useEffect(() => {
    // warm it up, so play() starts inside the click's activation window
    loadVoice().then(setVoiceId);
    const a = audioEl();
    const on = () => {
      setPlaying(true);
      setBlocked(false);
    };
    const off = () => setPlaying(false);
    const fail = () => {
      setPlaying(false);
      setFailed(true);
    };
    a.addEventListener("playing", on);
    a.addEventListener("pause", off);
    a.addEventListener("ended", off);
    a.addEventListener("error", fail);
    return () => {
      a.pause();
      a.removeEventListener("playing", on);
      a.removeEventListener("pause", off);
      a.removeEventListener("ended", off);
      a.removeEventListener("error", fail);
    };
  }, []);

  // Settings changed mid-line: apply them now.
  useEffect(() => {
    const a = audioEl();
    a.volume = volume;
    a.defaultPlaybackRate = speed;
    a.playbackRate = speed;
  }, [volume, speed]);

  const stop = useCallback(() => {
    seq.current++;
    audioEl().pause();
    setPlaying(false);
  }, []);

  // Turned off in settings: go quiet (the pause event clears `playing`).
  useEffect(() => {
    if (enabled) return;
    seq.current++;
    audioEl().pause();
  }, [enabled]);

  const start = useCallback(
    async (id, fromTop) => {
      const token = ++seq.current;
      const a = audioEl();
      setCurrentId(id);
      setFailed(false);
      setBlocked(false);
      if (!enabled || muted || !clipById[id]) {
        a.pause();
        return; // captions only
      }
      // Before any await, while a click still counts as one (Safari is strict).
      const g = audioGraph();
      if (g) {
        setAnalyser(g.analyser);
        g.ctx.resume().catch(() => {});
      }
      const v = await loadVoice();
      if (token !== seq.current) return;
      if (!v) {
        setFailed(true);
        return;
      }
      const src = `/narration/${encodeURIComponent(v)}/${encodeURIComponent(id)}.mp3`;
      if (!a.src.endsWith(src)) {
        a.src = src; // loading resets the rate, so set it after
      } else if (fromTop || a.ended) {
        a.currentTime = 0;
      }
      a.volume = volume;
      a.defaultPlaybackRate = speed;
      a.playbackRate = speed;
      try {
        await a.play();
      } catch (err) {
        // AbortError: a newer play() or stop() took over, which is fine.
        if (token !== seq.current || err?.name === "AbortError") return;
        setPlaying(false);
        if (err?.name === "NotAllowedError") setBlocked(true); // no click yet
        else setFailed(true);
      }
    },
    [enabled, muted, volume, speed],
  );

  // Same line again resumes where it paused; replay() starts it over.
  const play = useCallback((id) => start(id, false), [start]);
  const replay = useCallback(() => currentId && start(currentId, true), [start, currentId]);

  const setMuted = useCallback(
    (value) => {
      setMutedState(value);
      write(MUTE_KEY, value ? "1" : "0");
      if (value) stop();
    },
    [stop],
  );

  const setSpeed = useCallback((value) => {
    setSpeedPick(value);
    write(SPEED_KEY, String(value));
  }, []);

  return {
    play,
    stop,
    replay,
    playing,
    currentId,
    caption: currentId ? (clipById[currentId]?.text ?? "") : "",
    muted,
    setMuted,
    failed,
    enabled,
    // for the tour's speaking bar
    blocked, // the browser wants a click before it plays sound
    speed,
    setSpeed,
    audio: audioEl(), // the shared element: read currentTime/duration, listen for "ended"
    analyser, // Web Audio AnalyserNode once sound has played, else null
    voice: voiceId, // active voice folder, for /narration/<voice>/<clip>.words.json
  };
}
