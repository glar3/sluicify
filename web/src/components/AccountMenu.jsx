import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, LogOut, X } from "lucide-react";
import { api } from "../api.js";
import { dropLocal, partitionOf } from "../lib.js";

export const PROVIDERS = { google: "Google", github: "GitHub" };

const NOTICES = {
  failed: "Sign-in didn't complete. Try again.",
  cancelled: "Sign-in was cancelled.",
  unavailable: "Sign-in isn't available right now.",
};

export function SignInDialog({ available, open, onOpenChange, notice }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
        <Dialog.Content className="win fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-sm focus:outline-none">
          <div className="win-bar">
            <Dialog.Title className="truncate">sign in</Dialog.Title>
            <Dialog.Close aria-label="Close" className="ml-auto text-zinc-500 hover:text-zinc-100">
              <X size={14} />
            </Dialog.Close>
          </div>
          <div className="p-5 space-y-3">
            {NOTICES[notice] && (
              <p role="alert" className="text-sm text-rose-200">
                {NOTICES[notice]}
              </p>
            )}
            <Dialog.Description className="text-sm text-zinc-300">Keep your scans for 30 days and share them.</Dialog.Description>
            {available.length ? (
              available.map((p) => (
                <a
                  key={p}
                  href={`/auth/${p}/start`}
                  className="flex items-center justify-center h-11 rounded-lg border border-edge bg-desk font-display font-semibold text-zinc-100 hover:border-zinc-500"
                >
                  Continue with {PROVIDERS[p] ?? p}
                </a>
              ))
            ) : (
              <p className="text-sm text-zinc-400">Sign-in isn&apos;t set up on this server.</p>
            )}
            <p className="text-xs leading-relaxed text-zinc-500">
              We only learn your account ID and {available.includes("google") ? "email or " : ""}username. No access to your
              mail, files or repositories. Signing in means agreeing to the <a href="/acceptable-use" className="underline">terms</a>{" "}
              and <a href="/privacy" className="underline">privacy policy</a>.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export async function signOut(user) {
  await api.logout().catch(() => {});
  await dropLocal(partitionOf(user));
  window.location.assign("/");
}

// Header control: "Sign in", or the account's name with a small menu.
export function AccountMenu({ me }) {
  // ?signin=… comes back from the provider; a failure reopens the dialog.
  const [notice] = useState(() => new URLSearchParams(window.location.search).get("signin"));
  const [signInOpen, setSignInOpen] = useState(() => Boolean(notice) && notice !== "ok");
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (e.type === "keydown" ? e.key === "Escape" : !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (me === undefined) return <div className="w-20" aria-hidden />;
  if (!me.user) {
    if (!me.signIn?.available?.length) return null;
    return (
      <>
        <button
          type="button"
          data-tour="account-menu"
          onClick={() => setSignInOpen(true)}
          className="h-9 px-3 rounded-lg border border-edge text-sm font-semibold text-zinc-200 hover:border-zinc-500 shrink-0"
        >
          Sign in
        </button>
        <SignInDialog available={me.signIn.available} open={signInOpen} onOpenChange={setSignInOpen} notice={notice} />
      </>
    );
  }

  const label = me.user.displayName ?? "account";
  const item = "block w-full text-left px-3 py-2 text-sm text-zinc-200 hover:bg-white/5 rounded-md";
  return (
    <div ref={ref} data-tour="account-menu" className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="h-9 max-w-[11rem] px-3 rounded-lg border border-edge text-sm text-zinc-200 hover:border-zinc-500 inline-flex items-center gap-1.5"
      >
        <span className="truncate">{label}</span>
        <ChevronDown size={14} aria-hidden className="shrink-0" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-11 z-40 w-48 rounded-lg border border-edge bg-win p-1 shadow-xl">
          <a role="menuitem" href="/history" className={item}>
            My scans
          </a>
          <a role="menuitem" href="/shares" className={item}>
            Share links
          </a>
          <a role="menuitem" href="/settings" className={item}>
            Settings
          </a>
          <button role="menuitem" type="button" onClick={() => signOut(me.user)} className={`${item} inline-flex items-center gap-2`}>
            <LogOut size={14} aria-hidden /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
