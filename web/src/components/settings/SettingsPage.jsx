import { useCallback, useEffect, useRef, useState } from "react";
import { Window } from "../Window.jsx";
import { SignInDialog } from "../AccountMenu.jsx";
import { DeleteAccount } from "./DeleteAccount.jsx";
import { DataTab, ExperienceTab, HelpTab, ProfileTab, ScansTab, SecurityTab, SharingTab } from "./tabs.jsx";
import { Spinner, focus, primary } from "./ui.jsx";

// /settings/<tab>: one "settings" window with side tabs (a chip row on phones).
// Tabs are real links, so every tab deep-links and the app does a full load.
const TABS = [
  { id: "profile", label: "profile", title: "Your profile", sub: "How you show up on Sluicify.", Body: ProfileTab },
  { id: "experience", label: "experience", title: "How it feels", sub: "Narrator, motion and layout.", Body: ExperienceTab },
  { id: "scans", label: "scans and privacy", title: "Scans and privacy", sub: "How long scans are reused and kept.", Body: ScansTab },
  { id: "sharing", label: "sharing", title: "Sharing", sub: "Defaults for new share links.", Body: SharingTab },
  { id: "security", label: "security", title: "Sign-in and security", sub: "Ways in, and where you're signed in.", Body: SecurityTab },
  { id: "data", label: "your data", title: "Your data", sub: "Take it with you, or clear it out.", Body: DataTab },
  { id: "help", label: "help", title: "Help", sub: "Replay the intro, or find us.", Body: HelpTab },
  { id: "delete", label: "delete account", title: "Delete account", sub: "What goes, what stays, and what else you can do.", Body: DeleteAccount },
];

const page = (children) => <div className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-10">{children}</div>;
const TONE = { busy: "text-zinc-500", ok: "text-zinc-300", error: "text-rose-200" };

export function SettingsPage({ me, tab, reload }) {
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  const [status, setStatus] = useState(null);

  // Run a change, report it in the window's live region, refetch `me` on success.
  const save = useCallback(
    async (fn, { done = "saved", reload: refetch = true } = {}) => {
      setStatus({ tone: "busy", text: "saving…" });
      try {
        await fn();
      } catch (err) {
        setStatus({ tone: "error", text: `not saved: ${err.message}` });
        return err;
      }
      setStatus({ tone: "ok", text: done });
      if (refetch) reload?.();
      return null;
    },
    [reload],
  );

  if (me === undefined)
    return page(
      <Window title="settings">
        <h1 className="sr-only">Settings</h1>
        <Spinner />
      </Window>,
    );
  if (!me.user) return page(<SignedOut available={me.signIn?.available ?? []} />);

  const live = (
    <span aria-live="polite" title={status?.text} className={`block max-w-[45vw] truncate lg:max-w-md ${TONE[status?.tone] ?? ""}`}>
      {status?.text ?? ""}
    </span>
  );
  const { Body } = current;
  return page(
    <Window title="settings" right={live} bodyClassName="lg:grid lg:grid-cols-[200px_minmax(0,1fr)]">
      <TabNav active={current.id} />
      <div className="min-w-0 p-4 sm:p-6">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">{current.title}</h1>
        <p className="mt-1 text-sm text-zinc-400">{current.sub}</p>
        <div className="mt-6">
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
    <nav aria-label="settings sections" className="border-b border-edge lg:border-b-0 lg:border-r">
      <ul ref={list} onKeyDown={onKeyDown} className="relative flex gap-2 overflow-x-auto snap-x snap-mandatory scroll-px-3 p-3 lg:flex-col lg:gap-1 lg:overflow-visible">
        {TABS.map((t) => {
          const on = t.id === active;
          return (
            <li key={t.id} className="shrink-0 snap-start">
              <a
                ref={on ? current : undefined}
                href={`/settings/${t.id}`}
                aria-current={on ? "page" : undefined}
                className={`flex h-10 items-center whitespace-nowrap rounded-full border px-3 font-mono text-sm transition-colors
                  lg:h-9 lg:rounded-md lg:border-0 lg:border-l-2 ${focus}
                  ${on ? "border-cyan-200 bg-bar text-zinc-100" : "border-edge text-zinc-500 hover:text-zinc-200 lg:border-transparent"}`}
              >
                {t.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function SignedOut({ available }) {
  const [open, setOpen] = useState(false);
  return (
    <Window title="settings" bodyClassName="p-6 sm:p-8 space-y-4">
      <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">Settings</h1>
      <p className="text-sm text-zinc-300">Sign in to change how Sluicify works for you.</p>
      {available.length ? (
        <button type="button" onClick={() => setOpen(true)} className={primary}>
          sign in
        </button>
      ) : (
        <p className="text-sm text-zinc-400">Sign-in isn&apos;t set up on this server.</p>
      )}
      <SignInDialog available={available} open={open} onOpenChange={setOpen} />
    </Window>
  );
}
