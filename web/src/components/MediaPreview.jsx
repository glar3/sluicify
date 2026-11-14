import { useEffect, useRef, useState } from "react";
import { previewKind } from "../lib.js";

// Media loads straight from the original host in the visitor's browser.
// Some hosts block that (hotlink protection / CORS); we show a fallback then.
export function MediaPreview({ entry }) {
  const kind = previewKind(entry);
  const [failed, setFailed] = useState(false);
  if (!kind) return null;

  if (kind === "dash") {
    return <Fallback>DASH streams (.mpd) can't play here yet. Copy the URL into a player like VLC.</Fallback>;
  }
  if (failed) {
    return (
      <Fallback>
        This host doesn't allow its {kind === "image" ? "image" : "media"} to load on other sites. Try
        opening it in a new tab.
      </Fallback>
    );
  }

  const frame = "w-full rounded-md border border-border bg-black";
  return (
    <div className="rounded-md overflow-hidden">
      {kind === "image" && (
        <div className="checker rounded-md border border-border flex items-center justify-center p-3 min-h-32">
          <img
            src={entry.url}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="max-h-80 max-w-full object-contain"
          />
        </div>
      )}
      {kind === "video" && (
        <video src={entry.url} controls playsInline preload="metadata" onError={() => setFailed(true)} className={`${frame} max-h-80`} />
      )}
      {kind === "audio" && <audio src={entry.url} controls onError={() => setFailed(true)} className="w-full" />}
      {kind === "hls" && <HlsVideo url={entry.url} onError={setFailed} className={`${frame} max-h-80`} />}
    </div>
  );
}

function HlsVideo({ url, onError, className }) {
  const ref = useRef(null);

  useEffect(() => {
    const video = ref.current;
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = url; // Safari plays HLS natively
      return;
    }
    let hls;
    let cancelled = false;
    import("hls.js").then(({ default: Hls }) => {
      if (cancelled) return;
      if (!Hls.isSupported()) return onError(true);
      hls = new Hls();
      hls.on(Hls.Events.ERROR, (_event, data) => data.fatal && onError(true));
      hls.loadSource(url);
      hls.attachMedia(video);
    });
    return () => {
      cancelled = true;
      hls?.destroy();
    };
  }, [url, onError]);

  return <video ref={ref} controls playsInline className={className} />;
}

function Fallback({ children }) {
  return (
    <div className="rounded-md border border-dashed border-border px-4 py-6 text-center text-xs text-zinc-500">
      {children}
    </div>
  );
}
