import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button, Menu } from "glisse";
import { LogOut, User, X } from "lucide-react";
import { api } from "../api.js";
import { dropLocal, partitionOf } from "../lib.js";
import { dialogClass, enter, overlayClass } from "./settings/ui.jsx";

export const PROVIDERS = { google: "Google", github: "GitHub" };

const go = (href) => () => window.location.assign(href);

const NOTICES = {
  failed: "Sign-in didn't complete. Try again.",
  cancelled: "Sign-in was cancelled.",
  unavailable: "Sign-in isn't available right now.",
};

export function SignInDialog({ available, open, onOpenChange, notice }) {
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

// Header control: "Sign in", or the account's name with a small menu.
export function AccountMenu({ me }) {
  // ?signin=… comes back from the provider; a failure reopens the dialog.
  const [notice] = useState(() => new URLSearchParams(window.location.search).get("signin"));
  const [signInOpen, setSignInOpen] = useState(() => Boolean(notice) && notice !== "ok");

  if (me === undefined) return <div className="w-20" aria-hidden />;
  if (!me.user) {
    if (!me.signIn?.available?.length) return null;
    return (
      <>
        <Button data-tour="account-menu" className="shrink-0" onClick={() => setSignInOpen(true)}>
          Sign in
        </Button>
        <SignInDialog available={me.signIn.available} open={signInOpen} onOpenChange={setSignInOpen} notice={notice} />
      </>
    );
  }

  const label = me.user.displayName ?? "account";
  return (
    <div data-tour="account-menu" className="shrink-0">
      <Menu
        aria-label={`Account menu, ${label}`}
        icon={<User size={16} aria-hidden />}
        items={[
          { label, disabled: true },
          "separator",
          { label: "My scans", onSelect: go("/history") },
          { label: "Share links", onSelect: go("/shares") },
          { label: "Settings", onSelect: go("/settings") },
          "separator",
          { label: "Sign out", icon: <LogOut size={14} aria-hidden />, onSelect: () => signOut(me.user) },
        ]}
      />
    </div>
  );
}
