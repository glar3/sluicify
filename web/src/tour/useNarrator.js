import { useCallback, useEffect, useRef, useState } from "react";
import { clipById } from "./script.js";

// The narrator: plays pre-made clips from /narration/<active voice>/<id>.mp3
// and always exposes the line's text as a caption, so everything works with
// sound off, a missing file or a screen reader.
//
// It never autoplays: call play() only from a user action (a click on Play,
// or moving to the next step after the person has started listening).

const MUTE_KEY = "sluicify:narrator-muted";

let voice; // Promise<string | null>, the active voice id, fetched once
const loadVoice = () =>
  (voice ??= fetch("/narration/voices.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (typeof j?.active === "string" ? j.active : null))
    .catch(() => null));

let shared; // one audio element for the whole app, so two lines never overlap
const audioEl = () => (shared ??= new Audio());

function readMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function useNarrator(prefs) {
  const enabled = prefs?.narrator !== false;
  const volume = prefs?.narratorVolume ?? 0.8;
  const speed = prefs?.narratorSpeed ?? 1;

  const [currentId, setCurrentId] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [muted, setMutedState] = useState(readMuted);
  const seq = useRef(0); // the latest play() wins; older ones give up

  useEffect(() => {
    loadVoice(); // warm it up, so play() starts inside the click's activation window
    const a = audioEl();
    const on = () => setPlaying(true);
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
      if (!enabled || muted || !clipById[id]) {
        a.pause();
        return; // captions only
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
        if (token === seq.current && err?.name !== "AbortError") {
          setPlaying(false);
          setFailed(true);
        }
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
      try {
        localStorage.setItem(MUTE_KEY, value ? "1" : "0");
      } catch {
        // storage blocked: it just won't be remembered
      }
      if (value) stop();
    },
    [stop],
  );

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
  };
}
