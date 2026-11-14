import { useState } from "react";
import { useScan } from "./hooks/useScan.js";
import { UrlForm } from "./components/UrlForm.jsx";
import { ScanTerminal } from "./components/ScanTerminal.jsx";
import { ResultsList } from "./components/ResultsList.jsx";
import { RequestDetail } from "./components/RequestDetail.jsx";

export default function App() {
  const { status, data, error, run } = useScan();
  const [active, setActive] = useState(null);

  return (
    <div className="min-h-screen bg-canvas text-zinc-100 font-body flex flex-col">
      <header className="border-b border-[#1c1c22] px-4 py-4 flex items-center justify-center">
        <div className="w-full max-w-5xl flex flex-col gap-3">
          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-lg font-semibold tracking-tight">
              Sluicify
            </h1>
            <span className="font-mono text-[11px] text-zinc-600">
              paste a URL · see what it loads
            </span>
          </div>
          <UrlForm onSubmit={run} disabled={status === "loading"} />
        </div>
      </header>

      <main className="flex-1 flex overflow-hidden">
        {status === "idle" && (
          <div className="flex-1 flex items-center justify-center text-zinc-600 text-sm">
            Enter a URL to begin
          </div>
        )}

        {status === "loading" && (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="w-full max-w-md">
              <ScanTerminal />
            </div>
          </div>
        )}

        {status === "error" && (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="text-sm text-red-400 font-body max-w-md text-center">
              {error}
            </div>
          </div>
        )}

        {status === "success" && data && (
          <div className="flex-1 flex overflow-hidden">
            <div className="w-[60%] border-r border-[#1c1c22] overflow-y-auto p-4">
              <div className="mb-3 font-mono text-xs text-zinc-500">
                {data.total} requests ·{" "}
                {new Date(data.scannedAt).toLocaleString()}
              </div>
              <ResultsList
                groups={data.groups}
                activeUrl={active?.url}
                onSelect={setActive}
              />
            </div>

            <div className="w-[40%] overflow-y-auto p-4 bg-[#0a0a0c]">
              <RequestDetail entry={active} />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
