import { useState } from "react";
import { Button } from "glisse";
import { SignInDialog } from "./AccountMenu.jsx";
import { LibraryPage } from "./account/LibraryPage.jsx";
import { SharesPage } from "./account/SharesPage.jsx";
import { Spinner } from "./account/shared.jsx";

export const ACCOUNT_PAGES = {
  "/history": { title: "My scans", Body: LibraryPage },
  "/shares": { title: "Share links", Body: SharesPage },
};

export function AccountShell({ path, me }) {
  const { title, Body } = ACCOUNT_PAGES[path];
  const [signIn, setSignIn] = useState(false);
  return (
    <div className="flex-1 px-4 sm:px-8 py-6 sm:py-12 max-w-[960px] w-full mx-auto">
      {(me === undefined || !me.user) && <h1 className="font-display text-xl sm:text-[28px] font-semibold tracking-tight text-ink">{title}</h1>}
      {me === undefined ? (
        <Spinner />
      ) : !me.user ? (
        <div className="mt-6 text-sm text-ink">
          <p>Sign in to keep your scans and share them.</p>
          {me.signIn?.available?.length > 0 && (
            <Button className="mt-4" type="button" onClick={() => setSignIn(true)}>
              Sign in
            </Button>
          )}
          <SignInDialog available={me.signIn?.available ?? []} open={signIn} onOpenChange={setSignIn} />
        </div>
      ) : (
        <div className="mt-6">
          <Body me={me} title={title} />
        </div>
      )}
    </div>
  );
}
