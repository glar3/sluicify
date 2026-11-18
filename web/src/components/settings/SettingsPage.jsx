import { useCallback, useEffect, useRef, useState } from "react";
import { Window } from "../Window.jsx";
import { SignInDialog } from "../AccountMenu.jsx";
import { OriginNotice } from "../OriginNotice.jsx";
import { DeleteAccount } from "./DeleteAccount.jsx";
import { DataTab, ExperienceTab, ProfileTab, ScansTab, SecurityTab, SharingTab } from "./tabs.jsx";
import { Spinner, heading } from "./ui.jsx";
import { Button } from "glisse";

// /settings/<tab>: one panel with side tabs (a scrolling row on phones).
// Tabs are real links, so every tab deep-links and the app does a full load.
const TABS = [
  { id: "profile", label: "Profile", title: "Profile", Body: ProfileTab },
  { id: "experience", label: "Experience", title: "Experience", Body: ExperienceTab },
  { id: "scans", label: "Scans", title: "Scans", Body: ScansTab },
  { id: "sharing", label: "Sharing", title: "Sharing", Body: SharingTab },
  { id: "security", label: "Sign-in", title: "Sign-in", Body: SecurityTab },
  { id: "data", label: "Your data", title: "Your data", Body: DataTab },
  { id: "delete", label: "Delete account", title: "Delete account", Body: DeleteAccount },
];
// The old help tab's links.
const LINKS = [
  ["About", "/about"],
  ["Privacy", "/privacy"],
  ["Terms", "/acceptable-use"],
];

const page = (children) => <div className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-10">{children}</div>;
const TONE = { busy: "text-faint", ok: "text-muted", error: "text-danger" };

export function SettingsPage({ me, tab, reload }) {
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  const [status, setStatus] = useState(null);
  const clear = useRef(0);

  // Run a change, report it in the window's live region, refetch `me` on success.
  const save = useCallback(
    async (fn, { done = "Saved", reload: refetch = true, header = true } = {}) => {
      if (header) setStatus({ tone: "busy", text: "Saving…" });
      try {
        await fn();
      } catch (err) {
        if (header) setStatus({ tone: "error", text: `Not saved: ${err.message}` });
        return err;
      }
      if (header) {
        setStatus({ tone: "ok", text: done });
        clearTimeout(clear.current);
        clear.current = setTimeout(() => setStatus((s) => (s?.tone === "ok" ? null : s)), 5000); // a saved note fades
      }
      if (refetch) reload?.();
      return null;
    },
    [reload],
  );

  if (me === undefined)
    return page(
      <Window title="Settings">
        <h1 className="sr-only">Settings</h1>
        <Spinner />
      </Window>,
    );
  if (!me.user) return page(<SignedOut available={me.signIn?.available ?? []} signIn={me.signIn} />);

  const { Body } = current;
  return page(
    <Window title="Settings" bodyClassName="lg:grid lg:grid-cols-[200px_minmax(0,1fr)]">
      <TabNav active={current.id} />
      <div className="min-w-0 p-4 sm:p-6">
        {/* One heading per panel; the save status sits beside it and is announced politely. */}
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h1 className={heading}>{current.title}</h1>
          <span aria-live="polite" className={`text-sm ${TONE[status?.tone] ?? ""}`}>
            {status?.text ?? ""}
          </span>
        </div>
        <div className="max-w-2xl">
          <OriginNotice signIn={me.signIn} />
          <Body me={me} save={save} reload={reload} />
        </div>
      </div>
    </Window>,
  );
}

function TabNav({ active }) {
  const list = useRef(null);
  const current = useRef(null);

  // On phones the chip row scrolls sideways: bring the open tab into view.
  useEffect(() => {
    if (list.current && current.current) list.current.scrollLeft = current.current.offsetLeft - 12;
  }, []);

  // Arrow keys (and Home/End) move between the tab links; Enter follows one.
  function onKeyDown(e) {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step && e.key !== "Home" && e.key !== "End") return;
    const links = [...list.current.querySelectorAll("a")];
    const i = links.indexOf(document.activeElement);
    if (i === -1) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : (i + step + links.length) % links.length;
    links[next].focus();
  }

  return (
    <nav aria-label="Settings sections" className="border-b border-border lg:border-b-0 lg:border-r">
      <ul ref={list} onKeyDown={onKeyDown} className="relative flex gap-2 overflow-x-auto snap-x snap-mandatory scroll-px-3 p-3 lg:flex-col lg:gap-1 lg:overflow-visible">
        {TABS.map((t) => {
          const on = t.id === active;
          return (
            <li key={t.id} className="shrink-0 snap-start">
              <a
                ref={on ? current : undefined}
                href={`/settings/${t.id}`}
                aria-current={on ? "page" : undefined}
                className={`flex h-11 items-center whitespace-nowrap px-2 text-sm transition-colors duration-150 border-b-2
                  lg:h-9 lg:px-3 lg:border-b-0 lg:border-l-2
                  ${on ? "border-accent text-ink font-medium lg:bg-accent-soft" : "border-transparent text-muted hover:text-ink lg:hover:bg-wash/5"}`}
              >
                {t.label}
              </a>
            </li>
          );
        })}
      </ul>
      <p className="hidden lg:flex gap-3 px-6 pb-4 text-xs text-faint">
        {LINKS.map(([label, href]) => (
          <a key={href} href={href} className="hover:text-ink underline-offset-2 hover:underline">
            {label}
          </a>
        ))}
      </p>
    </nav>
  );
}

function SignedOut({ available, signIn }) {
  const [open, setOpen] = useState(false);
  return (
    <Window title="Settings" bodyClassName="p-6 sm:p-8 space-y-4">
      <h1 className="sr-only">Settings</h1>
      <p className="text-sm text-ink">Sign in to change how Sluicify works for you.</p>
      {available.length ? (
        <Button variant="filled" type="button" onClick={() => setOpen(true)}>
          Sign in
        </Button>
      ) : (
        <p className="text-sm text-muted">Sign-in isn&apos;t set up on this server.</p>
      )}
      <SignInDialog available={available} signIn={signIn} open={open} onOpenChange={setOpen} />
    </Window>
  );
}
