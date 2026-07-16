// photos.js — 拍照/相册 → canvas 压缩 → IndexedDB 入库；objectURL 引用计数缓存
// 压缩等异步操作全部在开 IDB 事务之前完成（事务内禁 await 非 IDB Promise，见 db.js 顶部说明）。

import * as db from './db.js';
import { store, setMeta } from './store.js';

const MAX_SIDE = 1280;      // 压缩原图最长边
const THUMB_SIDE = 320;     // 缩略图最长边
const FULL_QUALITY = 0.8;
const THUMB_QUALITY = 0.7;
const THUMB_CACHE_MAX = 300; // 缩略图 objectURL 缓存上限（约 300×15KB≈4.5MB 内存）

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (ok, err) => {
      URL.revokeObjectURL(url);
      ok ? resolve(img) : reject(err || new Error('图片无法读取'));
    };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = url;
    // 现代浏览器（iOS 13.4+ / Chrome 81+）解码时自动应用 EXIF 方向，无需手动旋转
    if (img.decode) img.decode().then(() => done(true)).catch(() => { /* 交给 onload/onerror */ });
  });
}

function drawScaled(source, srcW, srcH, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH)); // 不放大
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);
  return canvas;
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    if (canvas.toBlob) {
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('图片压缩失败')), 'image/jpeg', quality);
    } else {
      try {
        const dataURL = canvas.toDataURL('image/jpeg', quality);
        const bin = atob(dataURL.split(',')[1]);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type: 'image/jpeg' }));
      } catch (e) { reject(e); }
    }
  });
}

async function toStorable(blob) {
  if (db.isBlobSupported()) return { blob };
  return { buffer: await blob.arrayBuffer(), type: blob.type }; // 老 iOS 降级
}

let persistAsked = false;
async function requestPersistOnce() {
  if (persistAsked || !navigator.storage || !navigator.storage.persist) return;
  persistAsked = true;
  try {
    // 首次成功写入照片后再申请，比冷启动时申请更容易被授予
    const granted = await navigator.storage.persist();
    await setMeta('persistGranted', granted);
  } catch (e) { /* 忽略 */ }
}

async function bumpPhotoBytes(delta) {
  const cur = store.meta.photoBytes || 0;
  await setMeta('photoBytes', Math.max(0, cur + delta));
}

// 压缩并入库，返回 photoId。QuotaExceededError 会向上抛，由调用方提示用户。
export async function processPhotoFile(file) {
  const img = await loadImage(file);
  const srcW = img.naturalWidth, srcH = img.naturalHeight;
  if (!srcW || !srcH) throw new Error('图片无法读取');
  const fullCanvas = drawScaled(img, srcW, srcH, MAX_SIDE);
  const fullBlob = await canvasToBlob(fullCanvas, FULL_QUALITY);
  const thumbCanvas = drawScaled(fullCanvas, fullCanvas.width, fullCanvas.height, THUMB_SIDE);
  const thumbBlob = await canvasToBlob(thumbCanvas, THUMB_QUALITY);

  const id = db.uuid();
  const photoRec = {
    id, w: fullCanvas.width, h: fullCanvas.height,
    size: fullBlob.size, createdAt: Date.now(),
    ...(await toStorable(fullBlob)),
  };
  const thumbRec = { id, size: thumbBlob.size, ...(await toStorable(thumbBlob)) };
  await db.putPhoto(photoRec, thumbRec);
  await bumpPhotoBytes(fullBlob.size + thumbBlob.size);
  requestPersistOnce();
  return id;
}

// 删除照片记录并扣减统计、清缓存
export async function deletePhotosByIds(ids) {
  if (!ids || !ids.length) return;
  let freed = 0;
  for (const id of ids) {
    const [p, t] = await Promise.all([db.getOne('photos', id), db.getOne('thumbs', id)]);
    if (p) freed += p.size || 0;
    if (t) freed += t.size || 0;
  }
  await db.deletePhotos(ids);
  if (freed) await bumpPhotoBytes(-freed);
  for (const id of ids) { dropCacheEntry('thumb:' + id); dropCacheEntry('full:' + id); }
}

/* ---------- objectURL 缓存（引用计数 + LRU） ----------
   每个 createObjectURL 都有唯一归属的 revoke 路径：
   - full：release 后引用归零立即 revoke
   - thumb：留在 LRU 缓存里复用，仅当超出上限且引用归零时逐出 revoke */

const cache = new Map(); // key → { url, refs, touch }
let touchSeq = 0;

function dropCacheEntry(key) {
  const e = cache.get(key);
  if (e) { URL.revokeObjectURL(e.url); cache.delete(key); }
}

function evictThumbs() {
  if (cache.size <= THUMB_CACHE_MAX) return;
  const candidates = [...cache.entries()]
    .filter(([k, e]) => k.startsWith('thumb:') && e.refs <= 0)
    .sort((a, b) => a[1].touch - b[1].touch);
  let over = cache.size - THUMB_CACHE_MAX;
  for (const [k] of candidates) {
    if (over-- <= 0) break;
    dropCacheEntry(k);
  }
}

export async function acquirePhotoURL(id, kind = 'thumb') {
  if (!id) return null;
  const key = kind + ':' + id;
  const hit = cache.get(key);
  if (hit) { hit.refs++; hit.touch = ++touchSeq; return hit.url; }
  let blob = await db.getPhotoBlob(id, kind === 'thumb' ? 'thumbs' : 'photos');
  if (!blob && kind === 'thumb') blob = await db.getPhotoBlob(id, 'photos'); // 缩略图缺失回退原图
  if (!blob) return null;
  // await 期间可能已有并发请求写入同 key
  const again = cache.get(key);
  if (again) { again.refs++; again.touch = ++touchSeq; return again.url; }
  const url = URL.createObjectURL(blob);
  cache.set(key, { url, refs: 1, touch: ++touchSeq });
  evictThumbs();
  return url;
}

export function releasePhotoURL(id, kind = 'thumb') {
  if (!id) return;
  const key = kind + ':' + id;
  const e = cache.get(key);
  if (!e) return;
  e.refs = Math.max(0, e.refs - 1);
  if (kind === 'full' && e.refs === 0) dropCacheEntry(key);
  else evictThumbs();
}
