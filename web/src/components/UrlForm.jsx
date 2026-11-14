import { useState } from "react";

export function UrlForm({ onSubmit, disabled }) {
  const [url, setUrl] = useState("");

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  }

  return (
    <form onSubmit={handleSubmit} className="flex gap-2 w-full max-w-3xl">
      <input
        type="url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://example.com"
        disabled={disabled}
        className="flex-1 h-11 px-4 bg-[#0c0c0e] border border-[#1c1c22] rounded-md
                   font-mono text-sm text-zinc-100 placeholder:text-zinc-600
                   focus:outline-none focus:border-zinc-500 disabled:opacity-50"
        autoFocus
      />
      <button
        type="submit"
        disabled={disabled || !url.trim()}
        className="h-11 px-5 rounded-md bg-zinc-100 text-[#08080a] font-display font-semibold text-sm
                   hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        Scan
      </button>
    </form>
  );
}
