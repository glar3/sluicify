import { Component } from "react";

// A render error would otherwise blank the whole page. What a scan finds is arbitrary
// content from other sites, so one odd value should never take the app down.
export class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-desk text-ink font-body">
        <div role="alert" className="max-w-sm space-y-4">
          <h1 className="font-display text-2xl font-semibold tracking-tight">Something broke</h1>
          <p className="text-sm text-muted">This page hit an error it couldn&apos;t recover from. Reloading usually fixes it.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => window.location.reload()} className="btn-primary">
              Reload
            </button>
            <a href="/" className="btn-secondary">
              Go to the start
            </a>
          </div>
        </div>
      </main>
    );
  }
}
