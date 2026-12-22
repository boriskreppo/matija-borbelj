// ── Storage adapter ──────────────────────────────────────────
// Production (Vercel): photos + manifest live in Vercel Blob.
// Local dev (no BLOB_READ_WRITE_TOKEN): photos go to uploads/,
// manifest to .dev-data/manifest.json. Same API either way, so
// a later move to an own server only means a new adapter here.
import fs from 'node:fs/promises';
import path from 'node:path';

const useBlob = !!process.env.BLOB_READ_WRITE_TOKEN;
const ROOT = process.cwd();
const LOCAL_UPLOADS = path.join(ROOT, 'uploads');
const LOCAL_MANIFEST = path.join(ROOT, '.dev-data', 'manifest.json');
const MANIFEST_PATH = 'data/manifest.json';

export const EMPTY_MANIFEST = { gallery: [], heroDesktop: [], heroMobile: [] };

async function blob() {
  return import('@vercel/blob'); // lazy — local dev needs no node_modules
}

// Public URL of the manifest, built from the store id so reads never need
// list() — list() is a metered "advanced operation" and ran on every page view.
function manifestUrl() {
  // token format: vercel_blob_rw_<storeId>_<secret>
  const id = process.env.BLOB_READ_WRITE_TOKEN.split('_')[3]
    || (process.env.BLOB_STORE_ID || '').replace(/^store_/, '');
  return `https://${id.toLowerCase()}.public.blob.vercel-storage.com/${MANIFEST_PATH}`;
}

export async function readManifest() {
  if (useBlob) {
    // cache-busting query — blob CDN caches aggressively
    const res = await fetch(`${manifestUrl()}?v=${Date.now()}`);
    if (res.status === 404) return { ...EMPTY_MANIFEST }; // nothing saved yet
    // fail loudly: an empty list here could be saved over the real one
    if (!res.ok) throw new Error(`Manifest read failed: ${res.status}`);
    return res.json();
  }
  try {
    return JSON.parse(await fs.readFile(LOCAL_MANIFEST, 'utf8'));
  } catch {
    return { ...EMPTY_MANIFEST };
  }
}

export async function writeManifest(manifest) {
  const json = JSON.stringify(manifest, null, 2);
  if (useBlob) {
    const { put } = await blob();
    await put(MANIFEST_PATH, json, {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      cacheControlMaxAge: 60,
    });
    return;
  }
  await fs.mkdir(path.dirname(LOCAL_MANIFEST), { recursive: true });
  await fs.writeFile(LOCAL_MANIFEST, json);
}

// saves an already-processed webp; returns its public URL
export async function savePhoto(relPath, buffer) {
  if (useBlob) {
    const { put } = await blob();
    const res = await put(`photos/${relPath}`, buffer, {
      access: 'public',
      addRandomSuffix: false,
      contentType: 'image/webp',
      cacheControlMaxAge: 31536000, // photos are immutable (unique names)
    });
    return res.url;
  }
  const dest = path.join(LOCAL_UPLOADS, relPath);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, buffer);
  return `/uploads/${relPath}`;
}

export async function deletePhoto(url) {
  if (useBlob) {
    if (!/\.blob\.vercel-storage\.com\//.test(url)) return; // only our blobs
    const { del } = await blob();
    await del(url);
    return;
  }
  // local: only ever delete inside uploads/
  if (!url.startsWith('/uploads/')) return;
  const target = path.normalize(path.join(ROOT, url));
  if (!target.startsWith(LOCAL_UPLOADS + path.sep)) return;
  await fs.rm(target, { force: true });
}
