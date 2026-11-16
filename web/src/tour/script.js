// Everything the narrator says, in order. This is the single source for both
// the captions on screen and the generated audio: change a line here, then run
// `npm run narration:status` to see which clips need generating again.
//
// Audio lives in web/public/narration/<voice id>/<clip id>.mp3, one folder per
// voice, with a manifest.json recording the text each file was made from.
// `target` is the data-tour="…" element the tour highlights for that clip.
//
// Voice direction: calm, unhurried, plain words. Short sentences. No hype.

export const NARRATION = [
  // ---- Welcome (onboarding) ----
  {
    id: "welcome",
    part: "onboarding",
    text: "Hi. I'm the voice of Sluicify. When you give me a link, I open the page in a real browser and write down everything it loads, and who it lets watch. Before we start, what should I call you? You can skip anything here.",
  },
  {
    id: "found-us",
    part: "onboarding",
    text: "How did you find us? Pick whatever's closest. It just helps us understand where people come from.",
  },
  {
    id: "purpose",
    part: "onboarding",
    text: "And what brings you here? There's no wrong answer. It helps us explain the parts you'll care about most.",
  },
  {
    id: "tour-offer",
    part: "onboarding",
    text: "That's everything. I can show you around. It takes about two minutes, and you can stop whenever you like. Or you can explore on your own.",
  },

  // ---- Guided tour (runs on a sample scan) ----
  {
    id: "tour-intro",
    part: "tour",
    target: "sample-badge",
    text: "This is a sample scan of a made-up news site, so nothing here is real and no scan was used.",
  },
  {
    id: "address",
    part: "tour",
    target: "url-form",
    text: "Everything starts here. Paste any web address and press Scan. In about fifteen seconds, I'll have opened the page, waited for it to settle, and recorded every request it made.",
  },
  {
    id: "verdict",
    part: "tour",
    target: "grade-sticker",
    text: "This is the verdict. The grade starts at one hundred and loses points for trackers, for loading from lots of other sites, for cookies set by other companies, and for being heavy. The headline tells you how many companies were watching.",
  },
  {
    id: "consent",
    part: "tour",
    target: "facts",
    text: "These chips are the quick facts. I never click cookie banners, so anything you see here loaded before you agreed to anything. Tap a chip and it takes you straight to the evidence.",
  },
  {
    id: "companies",
    part: "tour",
    target: "companies",
    text: "Over here, the companies are grouped by what they do. Advertising, analytics, social, and so on. The bar shows how many requests each one made. Tap a name to see every request that went to it.",
  },
  {
    id: "requests",
    part: "tour",
    target: "tab-requests",
    text: "The Requests tab is the full list. You can search it, filter by type, show only other sites, or only failures, and sort by size. Press slash to jump to search, and the arrow keys to move through the list.",
  },
  {
    id: "detail",
    part: "tour",
    target: "detail-panel",
    text: "Pick any request to look closer. You'll see where it went, what came back, how big it was, and in plain words what it's for. Anything that looks like a password or a token is hidden before it ever reaches you.",
  },
  {
    id: "media",
    part: "tour",
    target: "tab-media",
    text: "Media collects the images, videos and streams the page loaded, so you can preview them right here. Previews load straight from the site that hosts them, which means that site can see your I.P. address. Trackers are never previewed.",
  },
  {
    id: "cookies",
    part: "tour",
    target: "tab-cookies",
    text: "Cookies shows what the page stored in the browser, and which ones came from other companies. You'll see names and settings, like how long each one lasts. Never the values. Those stay on our side.",
  },
  {
    id: "freshness",
    part: "tour",
    target: "result-status",
    text: "Up here, you can always see when this was captured, and whether it's fresh or a little stale. If you scan the same page again within the hour, I'll reuse what I have. Scan fresh always starts over.",
  },
  {
    id: "sharing",
    part: "tour",
    target: "share-button",
    text: "Share makes a read-only link. Before anything is public, you'll see exactly what it shows and when it ends. Cookie values, the values in web addresses, and anything that looks like a token are left out. You can turn a link off at any time.",
  },
  {
    id: "history",
    part: "tour",
    target: "account-menu",
    text: "Your saved scans and your links live in this menu. Opening a saved scan never scans again. Scans are kept for thirty days, and you can change that, or delete them, whenever you want.",
  },
  {
    id: "settings",
    part: "tour",
    target: "account-menu",
    text: "In settings, you can change how long things are kept, turn me off, slow me down, or replay this tour. That's the tour. Go and look at something you're curious about.",
  },
];

export const clipById = Object.fromEntries(NARRATION.map((c) => [c.id, c]));
