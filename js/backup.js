// backup.js — 导出/导入备份（zip，本地 fflate）
// 备份文件 = data.json（元数据） + photos/<id>.jpg + thumbs/<id>.jpg（照片原样二进制）
// 用户不装本 App、用任何解压工具也能看到照片；同时兼任换机迁移与 Safari→主屏幕 App 数据搬运通道。

import * as db from './db.js';
import { store, setMeta } from './store.js';
import { showBusy, hideBusy, fmtDate } from './ui.js';

// fflate 通过 UMD 挂在 window.fflate
function ff() {
  if (!window.fflate) throw new Error('压缩库未加载');
  return window.fflate;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function pad2(n) { return String(n).padStart(2, '0'); }
function dateStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

async function blobToU8(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

/* ---------------- 导出 ---------------- */

export async function exportBackup() {
  showBusy('正在准备备份…', 0);
  try {
    const [items, locations, categories, photos] = await Promise.all([
      db.getAll('items'), db.getAll('locations'), db.getAll('categories'), db.getAll('photos'),
    ]);

    const meta = {
      app: 'jiawu-shouna', schemaVersion: store.meta.schemaVersion || 1,
      exportedAt: Date.now(),
      counts: { items: items.length, locations: locations.length, categories: categories.length, photos: photos.length },
      locations, categories,
      items,
      photos: photos.map(p => ({ id: p.id, w: p.w, h: p.h, size: p.size, createdAt: p.createdAt })),
    };

    const files = {};
    files['data.json'] = enc.encode(JSON.stringify(meta));

    // 逐张读入照片二进制（照片本身已是 JPEG，zip 用 level 0 存储即可，快且省内存）
    let done = 0;
    for (const p of photos) {
      const full = await db.getPhotoBlob(p.id, 'photos');
      const thumb = await db.getPhotoBlob(p.id, 'thumbs');
      if (full) files['photos/' + p.id + '.jpg'] = [await blobToU8(full), { level: 0 }];
      if (thumb) files['thumbs/' + p.id + '.jpg'] = [await blobToU8(thumb), { level: 0 }];
      done++;
      showBusy(`正在打包照片 ${done}/${photos.length}…`, photos.length ? done / photos.length : 1);
    }

    showBusy('正在生成文件…', -1);
    const zipped = await new Promise((resolve, reject) => {
      ff().zip(files, { level: 0 }, (err, data) => err ? reject(err) : resolve(data));
    });
    // 复制到独立 ArrayBuffer，避免把整个 fflate 内存缓冲区绑给 Blob
    const blob = new Blob([zipped.slice()], { type: 'application/zip' });
    const filename = `收纳备份-${dateStamp()}.zip`;

    await setMeta('lastBackupAt', Date.now());
    await setMeta('dirtySinceBackup', false);
    hideBusy();

    await shareOrDownload(blob, filename);
    return { count: items.length, photos: photos.length };
  } catch (e) {
    hideBusy();
    throw e;
  }
}

async function shareOrDownload(blob, filename) {
  // iOS standalone 下 <a download> 不可靠，优先系统分享
  const file = new File([blob], filename, { type: 'application/zip' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // 用户取消
      // 其它错误则降级下载
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------------- 导入 ---------------- */

// 第一步：解析并校验，返回摘要（不写库），供 UI 让用户确认
export async function readBackup(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const unzipped = await new Promise((resolve, reject) => {
    ff().unzip(buf, (err, data) => err ? reject(err) : resolve(data));
  });
  if (!unzipped['data.json']) throw new Error('这不是有效的收纳备份文件（缺少 data.json）');
  let meta;
  try { meta = JSON.parse(dec.decode(unzipped['data.json'])); }
  catch (e) { throw new Error('备份文件已损坏，无法解析'); }
  if (meta.app !== 'jiawu-shouna') throw new Error('这不是本应用的备份文件');
  if ((meta.schemaVersion || 1) > (store.meta.schemaVersion || 1)) {
    throw new Error('备份来自更新版本的应用，请先升级本应用再恢复');
  }
  return {
    meta, unzipped,
    summary: {
      items: (meta.items || []).length,
      locations: (meta.locations || []).length,
      categories: (meta.categories || []).length,
      photos: (meta.photos || []).length,
      exportedAt: meta.exportedAt ? fmtDate(meta.exportedAt) : '未知时间',
    },
  };
}

// 第二步：覆盖恢复（清空并替换全部数据）
export async function restoreBackup(parsed) {
  const { meta, unzipped } = parsed;
  showBusy('正在清空当前数据…', -1);
  await db.clearAll();

  showBusy('正在恢复数据…', 0.1);
  await db.bulkPut('locations', meta.locations || []);
  await db.bulkPut('categories', meta.categories || []);

  // 物品分批写入
  const items = meta.items || [];
  const BATCH = 200;
  for (let i = 0; i < items.length; i += BATCH) {
    await db.bulkPut('items', items.slice(i, i + BATCH));
    showBusy('正在恢复物品…', items.length ? Math.min(1, (i + BATCH) / items.length) * 0.4 + 0.1 : 0.5);
  }

  // 照片：从 zip 里逐张还原为 Blob 写库
  const photos = meta.photos || [];
  let done = 0;
  for (const p of photos) {
    const fullU8 = unzipped['photos/' + p.id + '.jpg'];
    const thumbU8 = unzipped['thumbs/' + p.id + '.jpg'];
    if (!fullU8) { done++; continue; }
    const fullBlob = new Blob([fullU8.slice()], { type: 'image/jpeg' });
    const thumbBlob = thumbU8 ? new Blob([thumbU8.slice()], { type: 'image/jpeg' })
                              : fullBlob; // 缺缩略图则先用原图占位
    const photoRec = { id: p.id, w: p.w, h: p.h, size: p.size || fullBlob.size, createdAt: p.createdAt, ...(await toStorable(fullBlob)) };
    const thumbRec = { id: p.id, size: thumbBlob.size, ...(await toStorable(thumbBlob)) };
    await db.putPhoto(photoRec, thumbRec);
    done++;
    showBusy(`正在恢复照片 ${done}/${photos.length}…`, photos.length ? 0.5 + (done / photos.length) * 0.5 : 1);
  }

  // 重算照片总字节
  const allPhotos = await db.getAll('photos');
  const allThumbs = await db.getAll('thumbs');
  const totalBytes = [...allPhotos, ...allThumbs].reduce((a, r) => a + (r.size || 0), 0);
  await db.setMeta('photoBytes', totalBytes);
  await db.setMeta('schemaVersion', meta.schemaVersion || 1);
  await db.setMeta('lastBackupAt', meta.exportedAt || Date.now());
  await db.setMeta('dirtySinceBackup', false);

  showBusy('正在重新加载…', -1);
  // 重置内存 store 并重载
  store.ready = false;
  await reloadStore();
  hideBusy();
  return parsed.summary;
}

async function toStorable(blob) {
  if (db.isBlobSupported()) return { blob };
  return { buffer: await blob.arrayBuffer(), type: blob.type };
}

// 重新从库装载内存 store（避免重复初始化预置分类，这里直接重读）
async function reloadStore() {
  const [items, locations, categories, metaRows] = await Promise.all([
    db.getAll('items'), db.getAll('locations'), db.getAll('categories'), db.getAll('meta'),
  ]);
  const m = {};
  for (const r of metaRows) m[r.key] = r.value;
  store.items = items;
  store.locations = locations;
  store.categories = categories;
  store.meta = m;
  store.ready = true;
}
