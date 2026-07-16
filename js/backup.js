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
    await restoreOnePhoto(p, unzipped);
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

// 从解压后的 zip 里把一张照片写入库（photos + thumbs）。返回该照片新占用的字节数（缺文件返回 0）。
async function restoreOnePhoto(p, unzipped) {
  const fullU8 = unzipped['photos/' + p.id + '.jpg'];
  const thumbU8 = unzipped['thumbs/' + p.id + '.jpg'];
  if (!fullU8) return 0;
  const fullBlob = new Blob([fullU8.slice()], { type: 'image/jpeg' });
  const thumbBlob = thumbU8 ? new Blob([thumbU8.slice()], { type: 'image/jpeg' })
                            : fullBlob; // 缺缩略图则先用原图占位
  const photoRec = { id: p.id, w: p.w, h: p.h, size: p.size || fullBlob.size, createdAt: p.createdAt, ...(await toStorable(fullBlob)) };
  const thumbRec = { id: p.id, size: thumbBlob.size, ...(await toStorable(thumbBlob)) };
  await db.putPhoto(photoRec, thumbRec);
  return (photoRec.size || 0) + (thumbRec.size || 0);
}

/* ---------------- 合并导入 ----------------
   不清空本机数据。按内部 id 判断是否同一条：
   - 备份有、本机没有 → 新增
   - 两边都有（同 id）→ 比 updatedAt，谁更晚用谁的（物品）；位置/分类同 id 直接以备份为准补齐
   - 本机有、备份没有 → 原样保留
   同名但 id 不同的两条不会去重（都保留），避免误删。 */
export async function mergeBackup(parsed) {
  const { meta, unzipped } = parsed;
  showBusy('正在合并数据…', 0.05);

  const summary = { itemsAdded: 0, itemsUpdated: 0, itemsKept: 0, locationsAdded: 0, categoriesAdded: 0, photosAdded: 0 };

  // ---- 位置：按 id 合并，本机没有的才加 ----
  const localLocs = await db.getAll('locations');
  const localLocIds = new Set(localLocs.map(l => l.id));
  const newLocs = (meta.locations || []).filter(l => !localLocIds.has(l.id));
  if (newLocs.length) await db.bulkPut('locations', newLocs);
  summary.locationsAdded = newLocs.length;

  // ---- 分类：按 id 合并，本机没有的才加 ----
  const localCats = await db.getAll('categories');
  const localCatIds = new Set(localCats.map(c => c.id));
  const newCats = (meta.categories || []).filter(c => !localCatIds.has(c.id));
  if (newCats.length) await db.bulkPut('categories', newCats);
  summary.categoriesAdded = newCats.length;

  // ---- 物品：新增 / 按 updatedAt 择新更新 ----
  const localItems = await db.getAll('items');
  const localItemMap = new Map(localItems.map(it => [it.id, it]));
  const toWrite = [];
  // 需要引入照片的物品：本机不存在的物品、或更新后引用了新照片
  const photoIdsNeeded = new Set();
  for (const inc of (meta.items || [])) {
    const cur = localItemMap.get(inc.id);
    if (!cur) {
      toWrite.push(inc);
      summary.itemsAdded++;
      for (const pid of (inc.photoIds || [])) photoIdsNeeded.add(pid);
    } else if ((inc.updatedAt || 0) > (cur.updatedAt || 0)) {
      toWrite.push(inc);
      summary.itemsUpdated++;
      for (const pid of (inc.photoIds || [])) photoIdsNeeded.add(pid);
    } else {
      summary.itemsKept++;
    }
  }
  const BATCH = 200;
  for (let i = 0; i < toWrite.length; i += BATCH) {
    await db.bulkPut('items', toWrite.slice(i, i + BATCH));
    showBusy('正在合并物品…', toWrite.length ? 0.1 + Math.min(1, (i + BATCH) / toWrite.length) * 0.4 : 0.5);
  }

  // ---- 照片：只补本机缺失、且被上面新增/更新物品引用到的 ----
  const incPhotos = (meta.photos || []).filter(p => photoIdsNeeded.has(p.id));
  let bytesAdded = 0, done = 0;
  for (const p of incPhotos) {
    const exists = await db.getOne('photos', p.id);
    if (!exists) {
      bytesAdded += await restoreOnePhoto(p, unzipped);
      summary.photosAdded++;
    }
    done++;
    showBusy(`正在合并照片 ${done}/${incPhotos.length}…`, incPhotos.length ? 0.5 + (done / incPhotos.length) * 0.5 : 1);
  }

  if (bytesAdded) await db.setMeta('photoBytes', (store.meta.photoBytes || 0) + bytesAdded);
  await db.setMeta('dirtySinceBackup', true); // 合并后本机与任何一份备份都不同了，提醒重新备份

  showBusy('正在重新加载…', -1);
  store.ready = false;
  await reloadStore();
  hideBusy();
  return summary;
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
