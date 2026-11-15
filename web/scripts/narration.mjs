// Keeps generated narration in step with web/src/tour/script.js.
//
// Layout (all reusable, one folder per voice):
//   web/public/narration/voices.json            which voices exist, which is active
//   web/public/narration/<voice id>/<clip>.mp3  one file per line of the script
//   web/public/narration/<voice id>/manifest.json  the text hash each file was made from
//
//   npm run narration:status            what's missing or out of date, per voice
//   npm run narration:record -- <voice> <clip…|--all>   mark clips as generated from the current text
//
// The audio itself is made with the ElevenLabs MCP (or any tool) and saved at
// the path `status` prints; this script never calls a paid service.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NARRATION } from "../src/tour/script.js";

const ROOT = fileURLToPath(new URL("../public/narration/", import.meta.url));
const VOICES = join(ROOT, "voices.json");
const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback);
const write = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

const registry = readJson(VOICES, { active: null, voices: {} });
const [command = "status", voiceArg, ...rest] = process.argv.slice(2);

function statusOf(voice) {
  const dir = join(ROOT, voice);
  const manifest = readJson(join(dir, "manifest.json"), {});
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".mp3")) : [];
  const rows = NARRATION.map((clip) => {
    const file = join(dir, `${clip.id}.mp3`);
    const state = !existsSync(file)
      ? "missing"
      : manifest[clip.id]?.hash !== hash(clip.text)
        ? "stale"
        : "ok";
    return { id: clip.id, state, chars: clip.text.length, file };
  });
  const orphans = files.filter((f) => !NARRATION.some((c) => `${c.id}.mp3` === f));
  return { rows, orphans };
}

if (command === "status") {
  const voices = voiceArg ? [voiceArg] : Object.keys(registry.voices);
  if (!voices.length) console.log("No voices yet. Add one to web/public/narration/voices.json.");
  for (const voice of voices) {
    const { rows, orphans } = statusOf(voice);
    const todo = rows.filter((r) => r.state !== "ok");
    const label = registry.voices[voice]?.label ?? "";
    console.log(`\n${voice} ${label}${registry.active === voice ? " (active)" : ""}`);
    console.log(`  ${rows.length - todo.length}/${rows.length} up to date; ${todo.reduce((n, r) => n + r.chars, 0)} characters to generate`);
    for (const r of todo) console.log(`  ${r.state.padEnd(7)} ${r.id.padEnd(12)} ${r.chars} chars -> ${r.file}`);
    for (const o of orphans) console.log(`  orphan  ${o} (no line in the script)`);
  }
} else if (command === "record") {
  if (!voiceArg) throw new Error("Usage: narration:record -- <voice id> <clip id…|--all>");
  const dir = join(ROOT, voiceArg);
  const manifest = readJson(join(dir, "manifest.json"), {});
  const ids = rest.includes("--all") ? NARRATION.map((c) => c.id) : rest;
  for (const id of ids) {
    const clip = NARRATION.find((c) => c.id === id);
    const file = join(dir, `${id}.mp3`);
    if (!clip) throw new Error(`No clip "${id}" in script.js`);
    if (!existsSync(file)) throw new Error(`Missing ${file}`);
    manifest[id] = { hash: hash(clip.text), bytes: statSync(file).size, recordedAt: new Date().toISOString() };
  }
  write(join(dir, "manifest.json"), manifest);
  console.log(`Recorded ${ids.length} clip(s) for ${voiceArg}.`);
} else {
  throw new Error(`Unknown command: ${command}`);
}
