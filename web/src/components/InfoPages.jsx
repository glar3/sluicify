import { useEffect, useState } from "react";
import { TRACKER_CREDIT_URL } from "../glossary.js";

// The trust pages: /about, /privacy, /acceptable-use. Plain content, no state.
// The privacy page must match what the server really does; if logging or
// storage changes, update it in the same commit.

export const PAGES = {
  "/about": { title: "About Sluicify", Body: About },
  "/privacy": { title: "Privacy", Body: Privacy },
  "/acceptable-use": { title: "Acceptable use", Body: AcceptableUse },
};

// Public settings from the server (contact email); empty until configured.
function useSiteConfig() {
  const [cfg, setCfg] = useState({});
  useEffect(() => {
    fetch("/api/config")
      .then((r) => (r.ok ? r.json() : {}))
      .then(setCfg)
      .catch(() => {});
  }, []);
  return cfg;
}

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
      <article className="max-w-2xl mx-auto px-4 py-10 sm:py-14 text-sm leading-relaxed text-zinc-300 [&_h2]:font-display [&_h2]:text-base [&_h2]:text-zinc-100 [&_h2]:mt-8 [&_h2]:mb-2 [&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mb-1 [&_a]:text-cyan-200 [&_a]:underline [&_a]:underline-offset-2 [&_strong]:text-zinc-100">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-100 mb-4">{title}</h1>
        <Body contactEmail={contactEmail} />
      </article>
    </div>
  );
}

function About({ contactEmail }) {
  return (
    <>
      <p>
        Sluicify shows you everything a web page loads when you open it: the videos, the background data, the
        scripts, and the trackers. Paste a link, and Sluicify opens the page in a real browser on our server, records
        every request it makes, and gives the page a grade.
      </p>

      <h2>How a scan works</h2>
      <ul>
        <li>Our server opens the page in Chromium, waits for it to settle, and records each request.</li>
        <li>
          Every request is sorted (media, images, API, trackers and so on) and explained in plain English. Cookies,
          login tokens and passwords in the results are hidden.
        </li>
        <li>
          The grade starts at 100 and loses points for trackers, other sites, third-party cookies and page weight.
          &ldquo;How is this graded?&rdquo; on every report shows exactly where the points went.
        </li>
        <li>
          Sluicify&apos;s browser never clicks cookie banners. So every tracker and cookie it records loaded before
          any consent was given.
        </li>
      </ul>

      <h2>What a scan can&apos;t tell you</h2>
      <ul>
        <li>
          It&apos;s one visit, from our server&apos;s location. Ads and trackers change from visit to visit and by
          country, so two scans of the same page can differ.
        </li>
        <li>
          Trackers are recognised from a list. Anything not on it still shows up as a request to another site, just
          without a company name.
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
        <li>Fonts: Space Grotesk, Plus Jakarta Sans and JetBrains Mono (SIL Open Font License), served from our server.</li>
      </ul>

      <Contact email={contactEmail}>
        Questions, a site owner wondering why our scanner visited, or a problem to report:
      </Contact>
    </>
  );
}

function Privacy({ contactEmail }) {
  return (
    <>
      <p>
        Sluicify is a tool for seeing how websites track people, so it tries hard not to do it itself. It has no
        accounts, no ads, no analytics and no cookies.
      </p>

      <h2>When you scan a page</h2>
      <ul>
        <li>
          <strong>The address you enter</strong> is sent to our server, which opens it in its own browser. The site you
          scan sees our server, not you.
        </li>
        <li>
          <strong>Results aren&apos;t stored.</strong> The report, the screenshot and the list of requests are sent back
          to your browser and then forgotten by the server.
        </li>
        <li>
          <strong>Our logs keep one line per scan:</strong> the site&apos;s host name (never the full address, which can
          contain private tokens), how long it took, how many requests it found, and your IP address. Failed scans also
          note the error. Logs are capped at about 30 MB and the oldest lines are deleted first.
        </li>
        <li>
          <strong>Rate limiting:</strong> to allow a fair number of scans per day, the server counts scans per IP
          address. That count is kept in memory for 24 hours and is never written to disk.
        </li>
      </ul>

      <h2>What stays in your browser</h2>
      <ul>
        <li>
          Your last scan and view settings are kept for the current tab, so a refresh doesn&apos;t lose them. Closing the
          tab deletes them.
        </li>
        <li>
          Up to 8 recent scans (address, request count, date) are remembered on the start page. &ldquo;Clear&rdquo;
          removes them.
        </li>
      </ul>

      <h2>Other sites you might contact</h2>
      <ul>
        <li>
          <strong>Previews:</strong> when you play a video or view an image from a scan, your browser loads it directly
          from the site that hosts it, which can see your IP address. Sluicify never previews trackers.
        </li>
        <li>
          <strong>Links you open</strong> from a report go straight to that site.
        </li>
        <li>Fonts, scripts and icons all come from our own server.</li>
      </ul>

      <Contact email={contactEmail}>Questions about your data, or a request to remove log lines about you:</Contact>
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
      </ul>

      <h2>Streams</h2>
      <p>
        Finding a stream means showing its address and letting you preview it. It doesn&apos;t mean ripping the video.
        Sluicify never stores, downloads or re-streams media files; previews load straight from the original site.
      </p>

      <h2>No stored logins</h2>
      <p>Sluicify never asks for, accepts or stores passwords or cookies for any site.</p>

      <p>By using Sluicify you agree to these terms.</p>
    </>
  );
}

export function Footer() {
  return (
    <footer className="shrink-0 border-t border-border px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-600">
      <span>sluicify · see what a page loads</span>
      <nav aria-label="About Sluicify" className="flex gap-4 sm:ml-auto">
        <a href="/about" className="hover:text-zinc-300">
          About
        </a>
        <a href="/privacy" className="hover:text-zinc-300">
          Privacy
        </a>
        <a href="/acceptable-use" className="hover:text-zinc-300">
          Acceptable use
        </a>
      </nav>
    </footer>
  );
}
