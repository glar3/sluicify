import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, LoaderCircle } from "lucide-react";
import { hostOf, isSampleHost, previewKind, safeHref } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";
import { Button } from "glisse";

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
  if (isSampleHost(entry.url)) return <Fallback entry={entry}>Sample only: this made-up site has no real media to show.</Fallback>;

  if (kind === "dash") {
    return <Fallback entry={entry}>DASH streams (.mpd) can't play here yet. Copy the address into a player like VLC.</Fallback>;
  }
  if (state.error) return <Fallback entry={entry}>{state.error}</Fallback>;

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
        {kind === "hls" && <HlsVideo url={entry.url} onReady={ready} onError={fail} className={`${frame} max-h-80`} />}
      </div>
    </div>
  );
}

function HlsVideo({ url, onReady, onError, className }) {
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

  return <video ref={ref} controls playsInline onLoadedMetadata={onReady} onError={() => onError("host")} className={className} />;
}

function Fallback({ entry, children }) {
  const { copied, copy } = useCopy();
  const href = safeHref(entry.url);
  const btn = "inline-flex items-center gap-1.5 h-11 sm:h-8 px-3 rounded-md border border-strong text-xs text-ink transition-colors duration-150 hover:bg-wash/5";
  return (
    <div role="status" className="rounded-md border border-border bg-raised px-4 py-4 space-y-3">
      <p className="text-xs text-muted">{children}</p>
      <div className="flex flex-wrap gap-2">
        {href && (
          <a href={href} target="_blank" rel="noopener noreferrer" className={btn}>
            <ExternalLink size={13} aria-hidden /> Open in new tab
          </a>
        )}
        <Button type="button" onClick={() => copy(entry.url, "fallback")}>
          {copied === "fallback" ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
          {copied === "fallback" ? "Copied" : "Copy address"}
        </Button>
      </div>
    </div>
  );
}
