// Records the "Explain in detail" voice-over of the agentic-bidding video: one MP3 a part of
// social/agentic.json's `explain`, in the tour's voice (src/narration.json: voice, model,
// instructions), with `say` respelling what the voice should read differently from the page.
//   node site/social/explain-voice.mjs [--all]
// A clip is recorded again only when its words or the voice change (its name carries their hash).
// Writes public/audio/agentic-<n>-<hash>.mp3 and social/agentic-voice.json, which build.mjs reads.
// The key comes from OPENAI_API_KEY, or from the session's network proxy when that holds it.
import { readFileSync, writeFileSync, existsSync, readdirSync, rmSync, statSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "../public/audio");
const N = JSON.parse(readFileSync(join(HERE, "../src/narration.json"), "utf8"));
const A = JSON.parse(readFileSync(join(HERE, "agentic.json"), "utf8"));
const all = process.argv.includes("--all");
mkdirSync(OUT, { recursive: true });
const clips = [];
A.explain.forEach((e, i) => {
  const text = Object.entries(A.say || {}).reduce((t, [a, b]) => t.replaceAll(a, b), `${e.title}. ${e.text}`);
  const hash = createHash("sha1").update(`${N.model}|${N.voice}|${N.instructions}|${text}`).digest("hex").slice(0, 8);
  const file = `agentic-${i + 1}-${hash}.mp3`, path = join(OUT, file);
  if (all || !existsSync(path) || statSync(path).size < 2000) {
    const body = JSON.stringify({ model: N.model, voice: N.voice, input: text, instructions: N.instructions, response_format: "mp3" });
    execFileSync("curl", ["-sS", "--fail-with-body", "-m", "180", "https://api.openai.com/v1/audio/speech", "-H", `Authorization: Bearer ${process.env.OPENAI_API_KEY || "proxy-injected"}`, "-H", "Content-Type: application/json", "-d", body, "-o", path]);
    if (statSync(path).size < 2000) throw new Error(`part ${i + 1}: the API did not return audio (${readFileSync(path, "utf8").slice(0, 200)})`);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path, "-ac", "1", "-b:a", "48k", `${path}.tmp.mp3`]); execFileSync("mv", [`${path}.tmp.mp3`, path]);
    console.log(`explain-voice: recorded ${file} (${Math.round(statSync(path).size / 1024)} KB)`);
  }
  const seconds = Math.round(Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], { encoding: "utf8" })) * 10) / 10;
  clips.push({ file, seconds, bytes: statSync(path).size });
});
// clips of earlier wordings are removed
const keep = new Set(clips.map((c) => c.file));
for (const f of readdirSync(OUT)) if (/^agentic-\d+-[0-9a-f]{8}\.mp3$/.test(f) && !keep.has(f)) rmSync(join(OUT, f));
writeFileSync(join(HERE, "agentic-voice.json"), `${JSON.stringify({ voice: N.voice, model: N.model, recordedAt: new Date().toISOString().slice(0, 10), clips }, null, 1)}\n`);
console.log(`explain-voice: ${clips.length} clips, ${Math.round(clips.reduce((t, c) => t + c.seconds, 0))} s`);
