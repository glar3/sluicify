import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { hostOf, previewKind, samplePoster } from "../lib.js";

// Media loads straight from the original host in the visitor's browser.
// Some hosts block that (hotlink protection / CORS), some formats can't play
// here; the error says which it can tell. Remount (key) per address.
// state: "loading" until the media reports it is ready, then "ready", or
// { error: message }.
export function MediaPreview({ entry }) {
  const kind = previewKind(entry);
  const [state, setState] = useState("loading");
  const host = hostOf(entry.url) || "the host";
  // Stable, so the HLS player isn't rebuilt on every state change.
  const fail = useCallback(
    (why) => setState({ error: why === "format" ? "This format can't play here." : `Couldn't load from ${host}.` }),
    [host],
  );
  const ready = useCallback(() => setState((s) => (s === "loading" ? "ready" : s)), []);
  if (!kind) return null;
  if (entry.sample) {
    const poster = samplePoster(entry);
    if (!poster) return <Fallback>Sample data: this made-up site has no real media to play.</Fallback>;
    return (
      <div className="checker flex min-h-32 items-center justify-center rounded-md border border-border p-3">
        <img src={poster} alt="Illustration standing in for the sample image" className="max-h-80 max-w-full object-contain" />
      </div>
    );
  }

  if (kind === "dash") {
    return <Fallback>DASH streams (.mpd) can't play here yet. Copy the address above into a player like VLC.</Fallback>;
  }
  if (state.error) return <Fallback>{state.error}</Fallback>;

  const frame = "w-full rounded-md border border-border bg-black";
  return (
    <div className="space-y-2">
      {state === "loading" && (
        <div role="status" className="flex items-center gap-2 text-xs text-muted">
          <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
          Loading preview
        </div>
      )}
      <div className="rounded-md overflow-hidden">
        {kind === "image" && (
          <div className="checker rounded-md border border-border flex items-center justify-center p-3 min-h-32">
            <img
              src={entry.url}
              alt=""
              referrerPolicy="no-referrer"
              onLoad={ready}
              onError={() => fail("host")}
              className="max-h-80 max-w-full object-contain"
            />
          </div>
        )}
        {kind === "video" && (
          <video
            src={entry.url}
            poster={entry.thumb}
            controls
            playsInline
            preload="metadata"
            onLoadedMetadata={ready}
            onError={(e) => fail(e.currentTarget.error?.code === 3 || e.currentTarget.error?.code === 4 ? "format" : "host")}
            className={`${frame} max-h-80`}
          />
        )}
        {kind === "audio" && (
          <audio
            src={entry.url}
            controls
            onLoadedMetadata={ready}
            onError={(e) => fail(e.currentTarget.error?.code === 3 || e.currentTarget.error?.code === 4 ? "format" : "host")}
            className="w-full"
          />
        )}
        {kind === "hls" && <HlsVideo url={entry.url} poster={entry.thumb} onReady={ready} onError={fail} className={`${frame} max-h-80`} />}
      </div>
    </div>
  );
}

function HlsVideo({ url, poster, onReady, onError, className }) {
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
      if (!Hls.isSupported()) return onError("format");
      hls = new Hls();
      hls.on(Hls.Events.MANIFEST_PARSED, onReady);
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) onError(data.type === Hls.ErrorTypes.MEDIA_ERROR ? "format" : "host");
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    });
    return () => {
      cancelled = true;
      hls?.destroy();
    };
  }, [url, onReady, onError]);

  return <video ref={ref} poster={poster} controls playsInline onLoadedMetadata={onReady} onError={() => onError("host")} className={className} />;
}

// Why there is no preview. The inspector's top action group already has Open and Copy, so this
// is only the explanation, kept to one compact line.
function Fallback({ children }) {
  return (
    <p role="status" className="rounded-md border border-border bg-raised px-3 py-2 text-xs text-muted">
      {children}
    </p>
  );
}
