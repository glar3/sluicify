import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ActionMenu } from "./ActionMenu.jsx";
import { Check, LogIn, LogOut, User, X } from "lucide-react";
import { useTheme } from "../hooks/useTheme.js";
import { api } from "../api.js";
import { dropLocal, partitionOf } from "../lib.js";
import { dialogClass, enter, overlayClass } from "./settings/ui.jsx";
import { OriginNotice } from "./OriginNotice.jsx";

export const PROVIDERS = { google: "Google", github: "GitHub" };

const go = (href) => () => window.location.assign(href);

const NOTICES = {
  failed: "Sign-in didn't complete. Try again.",
  cancelled: "Sign-in was cancelled.",
  unavailable: "Sign-in isn't available right now.",
};

export function SignInDialog({ available, open, onOpenChange, notice, signIn }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content ref={enter} className={`${dialogClass} focus:outline-none`}>
          <div className="win-bar">
            <Dialog.Title className="truncate">Sign in</Dialog.Title>
            <Dialog.Close aria-label="Close" className="ml-auto grid size-7 place-items-center rounded-md text-muted hover:bg-wash/5 hover:text-ink">
              <X size={14} />
            </Dialog.Close>
          </div>
          <div className="p-5 space-y-3">
            <OriginNotice signIn={signIn} />
            {NOTICES[notice] && (
              <p role="alert" className="text-sm text-danger">
                {NOTICES[notice]}
              </p>
            )}
            <Dialog.Description className="text-sm text-ink">Sign in to keep scans for 30 days and share them by link.</Dialog.Description>
            {available.length ? (
              available.map((p) => (
                <a
                  key={p}
                  href={`/auth/${p}/start`}
                  className="btn-secondary w-full h-11 font-display font-semibold"
                >
                  Continue with {PROVIDERS[p] ?? p}
                </a>
              ))
            ) : (
              <p className="text-sm text-muted">Sign-in isn&apos;t set up on this server.</p>
            )}
            <p className="text-xs leading-relaxed text-muted">
              We only learn your account ID and {available.includes("google") ? "email or " : ""}username. No access to your
              mail, files or repositories. Signing in means agreeing to the <a href="/acceptable-use" className="text-accent underline underline-offset-2">terms</a>{" "}
              and <a href="/privacy" className="text-accent underline underline-offset-2">privacy policy</a>.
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

const THEMES = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];

// Initials from what the account already has: its display name, else its sign-in label.
// No image is invented; signed out shows the plain account icon.
function initialsOf(user) {
  const source = user.displayName || user.identities?.[0]?.label || "";
  const words = source.split(/[\s@._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}

// Header control: one account menu, signed in or not. It holds the account links, the
// sign-in entry when signed out, and the theme choice (system, light or dark).
export function AccountMenu({ me }) {
  // ?signin=… comes back from the provider; a failure reopens the dialog.
  const [notice] = useState(() => new URLSearchParams(window.location.search).get("signin"));
  const [signInOpen, setSignInOpen] = useState(() => Boolean(notice) && notice !== "ok");
  const { pref, setTheme } = useTheme();

  if (me === undefined) return <div className="size-10" aria-hidden />;

  const themeItems = [
    { label: "Theme", disabled: true },
    ...THEMES.map(([value, label]) => ({
      label,
      icon: pref === value ? <Check size={14} aria-hidden /> : <span className="inline-block size-3.5" aria-hidden />,
      onSelect: () => setTheme(value),
    })),
  ];

  if (!me.user) {
    const canSignIn = me.signIn?.available?.length > 0;
    return (
      <div data-tour="account-menu" className="shrink-0">
        <ActionMenu
          aria-label="Account menu"
          icon={<User size={16} aria-hidden />}
          items={[
            ...(canSignIn ? [{ label: "Sign in", icon: <LogIn size={14} aria-hidden />, onSelect: () => setSignInOpen(true) }, "separator"] : []),
            ...themeItems,
          ]}
        />
        {canSignIn && <SignInDialog available={me.signIn.available} signIn={me.signIn} open={signInOpen} onOpenChange={setSignInOpen} notice={notice} />}
      </div>
    );
  }

  const label = me.user.displayName ?? "account";
  const initials = initialsOf(me.user);
  return (
    <div data-tour="account-menu" className="shrink-0">
      <ActionMenu
        aria-label={`Account menu, ${label}`}
        icon={initials ? <span className="text-xs font-semibold" aria-hidden>{initials}</span> : <User size={16} aria-hidden />}
        items={[
          { label, disabled: true },
          "separator",
          { label: "My scans", onSelect: go("/history") },
          { label: "Share links", onSelect: go("/shares") },
          { label: "Settings", onSelect: go("/settings") },
          "separator",
          ...themeItems,
          "separator",
          { label: "Sign out", icon: <LogOut size={14} aria-hidden />, onSelect: () => signOut(me.user) },
        ]}
      />
    </div>
  );
}
