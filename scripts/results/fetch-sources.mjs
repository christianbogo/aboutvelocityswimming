import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { hash } from "./import-core.mjs";

const maxFile = 20 * 1024 * 1024, maxTotal = 100 * 1024 * 1024;
function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new Error("Source downloads require HTTPS URLs without credentials or fragments.");
  return url;
}
export function sourceSelection(catalog, ids = [], kinds = []) {
  if (!Array.isArray(catalog) || catalog.length > 100) throw new Error("Source catalog must contain up to 100 entries.");
  const seen = new Set();
  for (const item of catalog) {
    if (!item || !/^[a-z0-9][a-z0-9_-]{0,100}$/.test(item.id ?? "") || seen.has(item.id))
      throw new Error("Source IDs must be unique, plain filename-safe identifiers.");
    seen.add(item.id);
    const url = httpsUrl(item.url);
    if (!/\.(zip|hy3|cl2|sd3)$/i.test(url.pathname)) throw new Error("Source must identify a meet-result file.");
    if (item.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error("Invalid source checksum.");
    if (typeof item.kind !== "string" || !item.kind) throw new Error("A source kind is required.");
  }
  for (const id of ids) if (!seen.has(id)) throw new Error(`Unknown source ID: ${id}`);
  for (const kind of kinds) if (!catalog.some((s) => s.kind === kind)) throw new Error(`Unknown source kind: ${kind}`);
  const selected = catalog.filter((s) => (!ids.length || ids.includes(s.id)) && (!kinds.length || kinds.includes(s.kind)));
  if (!selected.length) throw new Error("No catalog sources match the selection.");
  return selected;
}

async function boundedDownload(sourceUrl, fetcher) {
  let url = httpsUrl(sourceUrl);
  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(60000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects === 5) throw new Error("Source redirect limit exceeded or missing destination.");
      url = httpsUrl(new URL(location, url).href);
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error(`Source download failed (${response.status}).`); }
    if ((response.headers.get("content-type") ?? "").includes("text/html")) {
      await response.body?.cancel(); throw new Error("Source returned an HTML page instead of meet results.");
    }
    if (Number(response.headers.get("content-length")) > maxFile) {
      await response.body?.cancel(); throw new Error("Source exceeds the 20 MB file limit.");
    }
    if (!response.body) throw new Error("Source returned no file content.");
    const chunks = []; let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > maxFile) throw new Error("Source exceeds the 20 MB file limit.");
      chunks.push(chunk);
    }
    if (!bytes) throw new Error("Source returned an empty file.");
    return { bytes: Buffer.concat(chunks), finalUrl: url.href };
  }
}

export async function fetchSources(sources, directory, checkpoint, fetcher = fetch) {
  sourceSelection(sources);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const receipt = { schemaVersion: 1, completed: false, sources: [] };
  let totalBytes = 0;
  await checkpoint(receipt);
  try {
    for (const source of sources) {
      const extension = new URL(source.url).pathname.split(".").at(-1).toLowerCase();
      const path = resolve(directory, `${source.id}.${extension}`);
      let existing;
      try {
        const info = await stat(path);
        if (!info.isFile() || info.size > maxFile) throw new Error(`Invalid cached file for ${source.id}.`);
        existing = await readFile(path);
      } catch (error) { if (error.code !== "ENOENT") throw error; }
      let bytes = existing, finalUrl = source.url, cached = false;
      if (existing && source.sha256) {
        if (hash(existing) !== source.sha256) throw new Error(`Cached checksum differs for ${source.id}; existing file was preserved.`);
        cached = true;
      } else {
        const downloaded = await boundedDownload(source.url, fetcher);
        bytes = downloaded.bytes; finalUrl = downloaded.finalUrl;
        if (source.sha256 && hash(bytes) !== source.sha256) throw new Error(`Downloaded checksum differs for ${source.id}; review the revised source before changing its catalog checksum.`);
        if (existing && hash(existing) !== hash(bytes)) throw new Error(`Downloaded contents changed for ${source.id}; existing file was preserved.`);
        cached = Boolean(existing);
      }
      totalBytes += bytes.byteLength;
      if (totalBytes > maxTotal) throw new Error("Selection exceeds the 100 MB total download limit.");
      if (!existing) await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
      receipt.sources.push({ ...source, path, sha256: hash(bytes), bytes: bytes.byteLength, finalUrl, cached });
      await checkpoint(receipt);
    }
    receipt.completed = true;
    await checkpoint(receipt);
    return receipt;
  } catch (error) {
    receipt.error = error.message;
    await checkpoint(receipt);
    throw error;
  }
}
