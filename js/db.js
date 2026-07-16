// db.js — IndexedDB 数据层封装
// 硬规则：所有写操作走 run()；事务回调内只发起 IDB 请求，禁止 await 任何非 IDB 的 Promise
//（IndexedDB 事务在遇到非 IDB 的 await 时会自动提交/关闭，压缩、解压等异步预处理必须在开事务之前完成）。

const DB_NAME = 'jiawu-shouna';
const DB_VERSION = 1;
const ALL_STORES = ['items', 'locations', 'categories', 'photos', 'thumbs', 'meta'];

let blobSupported = true;
export function isBlobSupported() { return blobSupported; }

// UUID：crypto.randomUUID 只在安全上下文可用（局域网 http://192.168.x.x 联调时不可用），降级到 v4 实现
export function uuid() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (e) { /* 继续降级 */ }
  const b = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [];
  for (let i = 0; i < 16; i++) h.push(b[i].toString(16).padStart(2, '0'));
  return `${h[0]}${h[1]}${h[2]}${h[3]}-${h[4]}${h[5]}-${h[6]}${h[7]}-${h[8]}${h[9]}-${h[10]}${h[11]}${h[12]}${h[13]}${h[14]}${h[15]}`;
}

let dbPromise = null;
export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); }
    catch (e) { reject(e); return; }
    req.onerror = () => reject(req.error || new Error('无法打开数据库'));
    req.onblocked = () => { /* 其它标签页占用旧版本，忽略 */ };
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const oldV = ev.oldVersion;
      // 贯穿式迁移：未来加版本时在下面追加 if (oldV < N) {...}，不要 break
      if (oldV < 1) {
        const items = db.createObjectStore('items', { keyPath: 'id' });
        items.createIndex('locationId', 'locationId', { unique: false });
        items.createIndex('categoryId', 'categoryId', { unique: false });
        items.createIndex('updatedAt', 'updatedAt', { unique: false });
        items.createIndex('tags', 'tags', { unique: false, multiEntry: true });
        const locs = db.createObjectStore('locations', { keyPath: 'id' });
        locs.createIndex('parentId', 'parentId', { unique: false });
        db.createObjectStore('categories', { keyPath: 'id' });
        db.createObjectStore('photos', { keyPath: 'id' });
        db.createObjectStore('thumbs', { keyPath: 'id' });
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
  return dbPromise;
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// 深拷贝为纯数据：读穿 Vue reactive 代理（否则 IndexedDB 结构化克隆会因 Proxy 报 DataCloneError），
// 保留 Blob/ArrayBuffer/File 不递归。所有写入 IDB 的对象都要先过这里。
function toPlain(v) {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Blob || v instanceof ArrayBuffer || v instanceof File) return v;
  if (ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v.map(toPlain);
  const out = {};
  for (const k of Object.keys(v)) out[k] = toPlain(v[k]);
  return out;
}
export { toPlain };

// 写事务助手。fn 同步发起请求，可返回一个值作为整体结果；事务 complete 后 resolve。
function run(storeNames, mode, fn) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error('事务失败'));
    t.onabort = () => reject(t.error || new Error('事务中止'));
    try { result = fn(t); }
    catch (e) { try { t.abort(); } catch (_) {} reject(e); }
  }));
}

// ---- 读 ----
export function getAll(storeName) {
  return openDB().then(db => reqP(db.transaction(storeName).objectStore(storeName).getAll()));
}
export function getOne(storeName, id) {
  return openDB().then(db => reqP(db.transaction(storeName).objectStore(storeName).get(id)));
}
export function countStore(storeName) {
  return openDB().then(db => reqP(db.transaction(storeName).objectStore(storeName).count()));
}

// ---- 单 store 写 ----（toPlain 读穿 reactive 代理，避免结构化克隆 DataCloneError）
export function put(storeName, value) {
  return run([storeName], 'readwrite', t => t.objectStore(storeName).put(toPlain(value)));
}
export function del(storeName, id) {
  return run([storeName], 'readwrite', t => t.objectStore(storeName).delete(id));
}
export function clearStore(storeName) {
  return run([storeName], 'readwrite', t => t.objectStore(storeName).clear());
}
export function bulkPut(storeName, values) {
  return run([storeName], 'readwrite', t => {
    const s = t.objectStore(storeName);
    for (const v of values) s.put(toPlain(v));
  });
}
export function clearAll() {
  return run(ALL_STORES, 'readwrite', t => {
    for (const s of ALL_STORES) t.objectStore(s).clear();
  });
}

// ---- meta 键值 ----
export function setMeta(key, value) {
  return run(['meta'], 'readwrite', t => t.objectStore('meta').put({ key, value: toPlain(value) }));
}
export async function getMeta(key, def) {
  const rec = await getOne('meta', key);
  return rec ? rec.value : def;
}

// ---- 照片：photos（压缩原图）与 thumbs（缩略图）分离，写/删保持原子 ----
export function putPhoto(photoRec, thumbRec) {
  return run(['photos', 'thumbs'], 'readwrite', t => {
    t.objectStore('photos').put(toPlain(photoRec));
    t.objectStore('thumbs').put(toPlain(thumbRec));
  });
}
export function deletePhotos(ids) {
  if (!ids || !ids.length) return Promise.resolve();
  return run(['photos', 'thumbs'], 'readwrite', t => {
    for (const id of ids) {
      t.objectStore('photos').delete(id);
      t.objectStore('thumbs').delete(id);
    }
  });
}

// 读照片 Blob，归一化兼容降级形态 {buffer, type}
export async function getPhotoBlob(id, storeName) {
  const rec = await getOne(storeName, id);
  if (!rec) return null;
  if (rec.blob instanceof Blob) return rec.blob;
  if (rec.buffer) return new Blob([rec.buffer], { type: rec.type || 'image/jpeg' });
  return null;
}

// 老 iOS（≤12）无法在 IndexedDB 存 Blob，探测一次；失败则 photos.js 改存 ArrayBuffer
export async function detectBlobSupport() {
  try {
    const testBlob = new Blob(['x'], { type: 'text/plain' });
    await setMeta('__blobtest', testBlob);
    const got = await getMeta('__blobtest');
    blobSupported = got instanceof Blob;
    await del('meta', '__blobtest');
  } catch (e) { blobSupported = false; }
  return blobSupported;
}
