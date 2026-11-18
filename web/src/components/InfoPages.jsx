import { TRACKER_CREDIT_URL } from "../glossary.js";
import { useSiteConfig } from "../hooks/useSiteConfig.js";

// The trust pages: /about, /privacy, /acceptable-use. Plain content, no state.
// The privacy page must match what the server really does; if logging or
// storage changes, update it in the same commit.

export const PAGES = {
  "/about": { title: "About Sluicify", Body: About },
  "/privacy": { title: "Privacy", Body: Privacy },
  "/acceptable-use": { title: "Acceptable use", Body: AcceptableUse },
};

function Contact({ email, children }) {
  if (!email) return null;
  return (
    <>
      <h2>Contact</h2>
      <p>
        {children} <a href={`mailto:${email}`}>{email}</a>
      </p>
    </>
  );
}

export function InfoPage({ path }) {
  const { title, Body } = PAGES[path];
  const { contactEmail } = useSiteConfig();
  return (
    <div className="flex-1">
      <article className="max-w-[720px] mx-auto px-4 py-12 sm:py-16 text-[15px] leading-[1.6] text-muted [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-ink [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:pt-6 [&_h2]:border-t [&_h2]:border-border [&_p]:mb-4 [&_ul]:mb-4 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mb-2 [&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2 [&_a:hover]:text-accent-hover [&_strong]:text-ink [&_strong]:font-semibold [&_code]:font-mono [&_code]:text-[13px] [&_code]:text-ink">
        <h1 className="font-display text-[40px] font-semibold leading-none tracking-[-0.04em] text-ink mb-8">{title}</h1>
        <Body contactEmail={contactEmail} />
      </article>
    </div>
  );
}

function About({ contactEmail }) {
  return (
    <>
      <p>
        Sluicify shows everything a web page loads: video, background data, scripts and trackers. Paste a link and it
        opens the page in a real browser on our server, records every request, and grades the page.
      </p>

      <h2>How a scan works</h2>
      <ul>
        <li>
          Every request is sorted (media, images, API, trackers and so on) and explained in plain English. Cookie values,
          login headers and common token parameters are hidden.
        </li>
        <li>
          The grade starts at 100 and loses points for trackers, other sites, third-party cookies and page weight.
          &ldquo;How is this graded?&rdquo; on every report shows where the points went.
        </li>
        <li>
          The browser never clicks cookie banners, so every tracker and cookie it records loaded before any consent.
        </li>
      </ul>

      <h2>What a scan can&apos;t tell you</h2>
      <ul>
        <li>
          It&apos;s one visit, from our server&apos;s location. Ads and trackers vary by visit and country, so two
          scans of the same page can differ.
        </li>
        <li>
          Trackers are recognised from a list. Anything not on it still shows as a request to another site, without a
          company name.
        </li>
        <li>A grade describes tracking and weight. It isn&apos;t a security audit or a legal judgement.</li>
      </ul>

      <h2>Credits</h2>
      <ul>
        <li>
          Tracker data:{" "}
          <a href={TRACKER_CREDIT_URL} target="_blank" rel="noopener noreferrer">
            DuckDuckGo Tracker Radar
          </a>
          , © Duck Duck Go, Inc., licensed{" "}
          <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener noreferrer">
            CC BY-NC-SA 4.0
          </a>
          .
        </li>
        <li>Video playback: hls.js (Apache 2.0). Browser automation: Playwright (Apache 2.0).</li>
        <li>Narrator voice: generated with ElevenLabs.</li>
        <li>Fonts: Space Grotesk, Plus Jakarta Sans and JetBrains Mono (SIL Open Font License).</li>
      </ul>

      <p>
        Using Sluicify means agreeing to the <a href="/acceptable-use">acceptable use</a> terms.
      </p>

      <Contact email={contactEmail}>
        Questions, a site owner wondering why our scanner visited, or a problem to report:
      </Contact>
    </>
  );
}

function Privacy({ contactEmail }) {
  return (
    <>
      <p>Sluicify has no ads and no analytics, and it doesn&apos;t sell or share personal data.</p>
      <p>Sluicify is run by Keegan Boshoff, an individual.</p>
      <p className="text-sm">Last updated 17 November 2026.</p>

      <h2>Without an account</h2>
      <ul>
        <li>
          <strong>The address you scan</strong> goes to our server, which opens it in its own browser. The site sees
          our server&apos;s IP address, not yours.
        </li>
        <li>
          <strong>Results aren&apos;t stored on our server.</strong> They&apos;re sent to your browser and forgotten.
        </li>
        <li>
          <strong>Your browser keeps</strong> your last 8 scans in full for 30 days, so a refresh or a click on a
          recent scan doesn&apos;t scan again. &ldquo;Clear&rdquo; under &ldquo;Recent on this device&rdquo; deletes all of them. It also keeps your
          theme and tour choices, and the tab you were on until you close it.
        </li>
      </ul>

      <h2>With an account</h2>
      <ul>
        <li>
          <strong>Sign-in</strong> is with Google or GitHub. We keep the provider, its ID for your account, and your
          email (Google) or username (GitHub). We never see your password. Signing in gives us no access to your email,
          files or repositories: we ask GitHub for no permissions and Google only for <code>openid</code> and{" "}
          <code>email</code>. We don&apos;t keep their access tokens.
        </li>
        <li>
          <strong>Cookies:</strong> one session cookie keeps you signed in, and one short-lived cookie protects the
          sign-in step. We set no others. A session ends after 7 days unused, 30 days at most, or when you sign out.
        </li>
        <li>
          <strong>Saved scans</strong> hold the page address (the #fragment is dropped and the values of query parameters named like token, key, code or password are hidden; the rest is kept as typed), the
          report, the screenshot, the requests with a few harmless headers, and cookie names and settings from the
          scanned site, never their values. They don&apos;t hold the unedited address (only a fingerprint of it), page
          contents or anyone&apos;s passwords. They&apos;re deleted after 30 days unless you choose 1 to 90, and you can
          delete any or all sooner. An account holds up to 100.
        </li>
        <li>
          <strong>Your name and choices:</strong> a display name if you set one, your settings, and the optional
          welcome answers about how you found Sluicify and what you use it for. Settings has a JSON download of your
          profile, sign-ins, settings, saved scans and links (screenshots left out).
        </li>
        <li>
          <strong>Share links</strong> exist only if you make one. A link shows a read-only copy: the address without
          its query string, the names (never the values) of its query parameters, the grade, counts, the requests with three harmless headers, cookie counts and the domains
          of other sites&apos; cookies, and the screenshot unless you leave it out. Your display name appears only if
          you choose it for that link. <strong>Anyone with the link can see it</strong> until it expires (7 days by
          default, 30 at most) or you revoke it. Revoking works at once, but copies people already made stay with them.
          Share pages ask search engines not to index them.
        </li>
        <li>
          <strong>Your browser</strong> keeps copies of up to 10 saved scans you opened, for offline use. Signing out,
          deleting a scan or deleting your account removes them.
        </li>
        <li>
          <strong>Deleting your account</strong> needs a sign-in from the last 10 minutes and the word{" "}
          <code>delete</code>. Delete now removes sign-ins, sessions, scans, settings and links at once. Keep it
          recoverable ends every session and turns off every link at once, removes the rest after 7 days, and signing in
          again within that time restores the account (links stay off).
        </li>
        <li>
          <strong>The narrator</strong> is a voice generated with ElevenLabs. The audio was made once and is served from
          our server, so playing it contacts no one else. You can turn it off in Settings.
        </li>
      </ul>

      <h2>Other sites you might contact</h2>
      <ul>
        <li>
          <strong>Previews:</strong> when you play a video or view an image from a scan, your browser loads it straight
          from the site that hosts it, which can see your IP address. On a shared page this happens only after you
          click &ldquo;Load previews&rdquo;. Sluicify never previews trackers.
        </li>
        <li>
          <strong>Links you open</strong> from a report go straight to that site, without telling it where you came
          from.
        </li>
        <li>
          <strong>Cloudflare:</strong> traffic to Sluicify passes through Cloudflare, which carries your requests to our server
          and can see them, including the addresses you scan.
        </li>
        <li>Google or GitHub learn that you signed in to Sluicify. Fonts, scripts and icons come from our own server.</li>
      </ul>

      <h2>Logs and backups</h2>
      <ul>
        <li>
          <strong>Logs</strong> keep one line per event. For scans: the site&apos;s host name (never the full address),
          the time it took, the number of requests and your IP address, plus the error if it failed. For sign-in events:
          the provider, our internal account ID and your IP address. Never passwords, tokens, cookies or share links.
          Logs are capped at about 30 MB and the oldest lines go first. On a quiet site a line can stay for months.
        </li>
        <li>
          <strong>Backups:</strong> a copy of the database is made daily and kept for 7 days on the same server.
          Something you delete can stay in a backup for up to 8 days. With the recoverable account deletion the data is kept 7 days first, so it can take about 15 days to leave the backups.
        </li>
        <li>
          <strong>Rate limits</strong> count requests per IP address and per account, in memory. They reset when the
          server restarts.
        </li>
      </ul>

      <p>You can download, change or delete your account data in Settings. For anything else, use the contact below.</p>

      <Contact email={contactEmail}>
        Questions about your data, to ask what we hold, or to have log lines about you removed:
      </Contact>
    </>
  );
}

function AcceptableUse() {
  return (
    <>
      <p>
        Sluicify is a diagnostic and research tool for understanding what a web page loads: media, API calls, scripts,
        trackers and stream manifests.
      </p>

      <h2>Intended use</h2>
      <ul>
        <li>
          Developers, QA engineers, security researchers, journalists and site owners inspecting their own or publicly
          accessible pages.
        </li>
        <li>
          Debugging network behaviour, finding trackers, and discovering publicly available stream manifests for
          legitimate analysis.
        </li>
      </ul>

      <h2>Not allowed</h2>
      <ul>
        <li>Getting around DRM, paywalls or access controls.</li>
        <li>Downloading or redistributing copyrighted media without permission.</li>
        <li>Scanning private, internal or non-public addresses. Sluicify blocks these automatically.</li>
        <li>Storing or sharing other people&apos;s logins, session cookies or authentication tokens.</li>
        <li>Anything that breaks the target site&apos;s terms of service or the law.</li>
        <li>Attacking the service or putting other people at risk.</li>
      </ul>

      <h2>Streams</h2>
      <p>
        Finding a stream means showing its address and letting you preview it. It doesn&apos;t mean ripping the video.
        Sluicify never keeps or re-streams media files; previews load straight from the original site. The one exception
        is a small still picture of a video the page was playing when the scan ended, used as its thumbnail. It is shown
        only in the result you get from that scan: it is not saved to your history, not included in share links, and gone
        when you close the page.
      </p>

      <h2>Logins and cookies</h2>
      <p>
        Sluicify never asks for, accepts or stores passwords for any site. Saved scans keep the names and settings of the
        cookies a page set, never their values.
      </p>

      <h2>Accounts</h2>
      <ul>
        <li>
          You need a Google or GitHub account to save or share scans. Keep at least one sign-in working: without it
          there is no way to recover your account.
        </li>
        <li>We may suspend or delete accounts and share links that break these terms.</li>
        <li>
          Limits: 100 saved scans, 50 live share links, and daily scan limits. Scans are kept up to 90 days and share
          links last up to 30.
        </li>
      </ul>

      <h2>Sharing</h2>
      <ul>
        <li>You are responsible for what you share and who you send it to. Only share scans of pages you may show others.</li>
        <li>
          A share link is public to anyone who has it. Expiring or revoking it stops the link, but can&apos;t remove
          copies people already made.
        </li>
        <li>Share pages ask search engines not to index them. That is a request, not access control.</li>
      </ul>

      <h2>Third-party content</h2>
      <p>
        A scan describes what other sites loaded. Their screenshots, names, logos and media belong to their owners.
        Sluicify grants you no rights to them, and a scan is not permission to download, copy or republish their media.
      </p>

      <p>By using Sluicify you agree to these terms.</p>
    </>
  );
}
