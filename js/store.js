// store.js — 内存数据仓库（写穿透：先落 IndexedDB 成功、再改内存，失败不改内存不静默丢数据）
// 家庭物品量级（几百~几千条）全量常驻内存，搜索/筛选/树路径全部内存计算。

import * as db from './db.js';
import { guessCategoryName } from './classify.js';

const { reactive } = Vue;

export const store = reactive({
  ready: false,
  fatalError: null,   // 打开数据库失败（无痕模式等）
  items: [],
  locations: [],
  categories: [],
  meta: {},
});

const DEFAULT_CATEGORIES = [
  ['衣物', '👕'], ['鞋帽', '👟'], ['药品', '💊'], ['工具', '🔧'],
  ['文件证件', '📄'], ['电子数码', '🔌'], ['厨房', '🍳'], ['清洁', '🧹'],
  ['玩具', '🧸'], ['书籍', '📚'], ['杂物', '📦'],
];

export async function initStore() {
  try {
    await db.openDB();
  } catch (e) {
    store.fatalError = '无法打开本地数据库。请不要使用无痕/隐私模式，或换一个浏览器打开。';
    return;
  }
  await db.detectBlobSupport();
  const [items, locations, categories, metaRows] = await Promise.all([
    db.getAll('items'), db.getAll('locations'), db.getAll('categories'), db.getAll('meta'),
  ]);
  const meta = {};
  for (const r of metaRows) meta[r.key] = r.value;
  store.meta = meta;

  if (!meta.schemaVersion) {
    const cats = DEFAULT_CATEGORIES.map(([name, icon], i) => ({
      id: db.uuid(), name, icon, iconPhotoId: null, sortOrder: i + 1,
    }));
    await db.bulkPut('categories', cats);
    await setMeta('schemaVersion', 1);
    await setMeta('installedAt', Date.now());
    categories.push(...cats);
  }

  store.items = items;
  store.locations = locations;
  store.categories = categories;
  store.ready = true;
}

export async function setMeta(key, value) {
  await db.setMeta(key, value);
  store.meta[key] = value;
}

// 任何数据变动后标记「有未备份改动」，导出备份时清除
async function markDirty() {
  if (store.meta.dirtySinceBackup !== true) await setMeta('dirtySinceBackup', true);
}

/* ================= 位置（树，邻接表） ================= */

export function getLocation(id) {
  return store.locations.find(l => l.id === id) || null;
}
export function childrenOf(parentId) {
  return store.locations
    .filter(l => (l.parentId || null) === (parentId || null))
    .sort((a, b) => (a.sortOrder - b.sortOrder) || (a.createdAt - b.createdAt));
}
// 从根到该节点的路径数组，带环保护
export function locationPath(id) {
  const path = [];
  const seen = new Set();
  let cur = getLocation(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    path.unshift(cur);
    cur = cur.parentId ? getLocation(cur.parentId) : null;
  }
  return path;
}
export function locationPathText(id, sep = ' › ') {
  if (!id) return '';
  const p = locationPath(id);
  return p.length ? p.map(l => l.name).join(sep) : '';
}
export function subtreeIds(id) {
  const out = new Set([id]);
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift();
    for (const c of store.locations) {
      if (c.parentId === cur && !out.has(c.id)) { out.add(c.id); queue.push(c.id); }
    }
  }
  return out;
}
export function itemsAt(locationId) {
  return store.items.filter(i => (i.locationId || null) === (locationId || null));
}
export function itemCountInSubtree(id) {
  const ids = subtreeIds(id);
  let n = 0;
  for (const it of store.items) if (it.locationId && ids.has(it.locationId)) n++;
  return n;
}

export async function addLocation(parentId, name) {
  name = (name || '').trim();
  if (!name) throw new Error('名称不能为空');
  const siblings = childrenOf(parentId);
  const rec = {
    id: db.uuid(),
    parentId: parentId || null,
    name,
    sortOrder: siblings.length ? Math.max(...siblings.map(s => s.sortOrder || 0)) + 1 : 1,
    createdAt: Date.now(),
  };
  await db.put('locations', rec);
  store.locations.push(rec);
  await markDirty();
  return rec;
}

// 在指定父级下按名字找直接子位置（同名取第一个）
export function findChildByName(parentId, name) {
  name = (name || '').trim();
  return store.locations.find(l =>
    (l.parentId || null) === (parentId || null) && l.name === name) || null;
}

// 按路径逐级"有则复用、无则新建"，返回 { locationId, created: [新建的名字…] }
// names 形如 ['主卧','衣柜']；用于语音指令里"把X放在A的B里"时自动补建缺失层级。
export async function ensureLocationPath(names) {
  const created = [];
  let parentId = null;
  for (const raw of names) {
    const name = (raw || '').trim();
    if (!name) continue;
    let node = findChildByName(parentId, name);
    if (!node) { node = await addLocation(parentId, name); created.push(name); }
    parentId = node.id;
  }
  return { locationId: parentId, created };
}

export async function renameLocation(id, name) {
  name = (name || '').trim();
  const loc = getLocation(id);
  if (!loc || !name) return;
  const rec = { ...loc, name };
  await db.put('locations', rec);
  Object.assign(loc, rec);
  await markDirty();
}

// 与相邻兄弟交换排序；dir 为 -1（上移）或 1（下移）
export async function moveLocation(id, dir) {
  const loc = getLocation(id);
  if (!loc) return;
  const siblings = childrenOf(loc.parentId);
  const idx = siblings.findIndex(s => s.id === id);
  const other = siblings[idx + dir];
  if (!other) return;
  const a = { ...loc, sortOrder: other.sortOrder };
  const b = { ...other, sortOrder: loc.sortOrder };
  await db.bulkPut('locations', [a, b]);
  Object.assign(getLocation(a.id), a);
  Object.assign(getLocation(b.id), b);
}

// 改变位置的上级（调整层级）。newParentId=null 表示提升为顶层房间。
// 防呆：不能移到自己、也不能移到自己的子孙下面（否则树成环、断裂）。
export async function reparentLocation(id, newParentId) {
  const loc = getLocation(id);
  if (!loc) throw new Error('位置不存在');
  newParentId = newParentId || null;
  if (newParentId === id) throw new Error('不能移动到它自己');
  if (newParentId === (loc.parentId || null)) return loc; // 没变化
  if (newParentId && subtreeIds(id).has(newParentId)) {
    throw new Error('不能移动到它自己的下级里');
  }
  if (newParentId && findChildByName(newParentId, loc.name)) {
    throw new Error(`目标位置下已有同名的「${loc.name}」`);
  }
  const siblings = childrenOf(newParentId);
  const rec = {
    ...loc,
    parentId: newParentId,
    sortOrder: siblings.length ? Math.max(...siblings.map(s => s.sortOrder || 0)) + 1 : 1,
  };
  await db.put('locations', rec);
  Object.assign(loc, rec);
  await markDirty();
  return loc;
}

// 删除保护：子树内还有物品或子位置则拒绝
export async function deleteLocation(id) {
  const subs = childrenOf(id).length;
  const ids = subtreeIds(id);
  let itemCount = 0;
  for (const it of store.items) if (it.locationId && ids.has(it.locationId)) itemCount++;
  if (subs > 0 || itemCount > 0) {
    const err = new Error(`该位置下还有 ${itemCount} 件物品、${subs} 个子位置，请先移走或删除`);
    err.code = 'NOT_EMPTY';
    throw err;
  }
  await db.del('locations', id);
  const i = store.locations.findIndex(l => l.id === id);
  if (i >= 0) store.locations.splice(i, 1);
  await markDirty();
}

// 常用房间一键创建
export const COMMON_ROOMS = ['客厅', '卧室', '厨房', '卫生间', '阳台', '书房', '储物间', '玄关'];
export async function createRooms(names) {
  for (const n of names) await addLocation(null, n);
}

// 最近使用的位置（选位置时的快捷项）
export function recentLocations(limit = 3) {
  const ids = store.meta.recentLocationIds || [];
  return ids.map(id => getLocation(id)).filter(Boolean).slice(0, limit);
}
async function touchRecentLocation(id) {
  if (!id) return;
  const ids = (store.meta.recentLocationIds || []).filter(x => x !== id);
  ids.unshift(id);
  await setMeta('recentLocationIds', ids.slice(0, 5));
}

/* ================= 分类 ================= */

export function getCategory(id) {
  return store.categories.find(c => c.id === id) || null;
}
export function sortedCategories() {
  return [...store.categories].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
}
export function itemCountInCategory(id) {
  return store.items.reduce((n, it) => n + (it.categoryId === id ? 1 : 0), 0);
}
export async function addCategory(name, icon, iconPhotoId = null) {
  name = (name || '').trim();
  if (!name) throw new Error('名称不能为空');
  const rec = {
    id: db.uuid(), name, icon: icon || CATEGORY_ICON_HINT[name] || '🏷️', iconPhotoId: iconPhotoId || null,
    sortOrder: store.categories.length ? Math.max(...store.categories.map(c => c.sortOrder || 0)) + 1 : 1,
  };
  await db.put('categories', rec);
  store.categories.push(rec);
  await markDirty();
  return rec;
}

// 常见分类名 → 默认 emoji（语音/自动分类新建分类时用）
const CATEGORY_ICON_HINT = {
  衣物: '👕', 鞋帽: '👟', 药品: '💊', 工具: '🔧', 文件证件: '📄',
  电子数码: '🔌', 厨房: '🍳', 清洁: '🧹', 玩具: '🧸', 书籍: '📚',
  母婴: '🍼', 杂物: '📦',
};

export function getCategoryByName(name) {
  name = (name || '').trim();
  if (!name) return null;
  return store.categories.find(c => c.name === name) || null;
}

// 按分类名"有则复用、无则新建"，返回 { categoryId, created(bool) }
export async function ensureCategoryByName(name) {
  name = (name || '').trim();
  if (!name) return { categoryId: null, created: false };
  const existing = getCategoryByName(name);
  if (existing) return { categoryId: existing.id, created: false };
  const rec = await addCategory(name);
  return { categoryId: rec.id, created: true };
}

// 根据物品名自动推断分类名（命中词库才返回，否则 null）
export function autoCategoryName(itemName) {
  return guessCategoryName(itemName);
}
export async function updateCategory(id, patch) {
  const cat = getCategory(id);
  if (!cat) return;
  const rec = { ...cat, ...patch };
  await db.put('categories', rec);
  Object.assign(cat, rec);
  await markDirty();
}
// 删分类：相关物品的 categoryId 批量置空（弱引用语义）。
// 若该分类用了自定义图片图标，返回其 iconPhotoId，由调用方清理照片（store 不反向依赖 photos.js）。
export async function deleteCategory(id) {
  const cat = getCategory(id);
  const orphanPhotoId = cat && cat.iconPhotoId ? cat.iconPhotoId : null;
  const affected = store.items.filter(it => it.categoryId === id).map(it => ({ ...it, categoryId: null }));
  if (affected.length) await db.bulkPut('items', affected);
  await db.del('categories', id);
  for (const rec of affected) {
    const it = store.items.find(x => x.id === rec.id);
    if (it) it.categoryId = null;
  }
  const i = store.categories.findIndex(c => c.id === id);
  if (i >= 0) store.categories.splice(i, 1);
  await markDirty();
  return { orphanPhotoId };
}

/* ================= 标签 ================= */

export function allTags() {
  const count = new Map();
  for (const it of store.items) {
    for (const t of (it.tags || [])) count.set(t, (count.get(t) || 0) + 1);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'))
    .map(([tag, n]) => ({ tag, count: n }));
}

/* ================= 物品 ================= */

export function getItem(id) {
  return store.items.find(i => i.id === id) || null;
}

export async function addItem(data) {
  const now = Date.now();
  // 未指定分类时，按名字自动归类（命中词库才归；命中不了留空，不瞎猜）
  let categoryId = data.categoryId || null;
  let autoCategorized = null;
  if (!categoryId && data.autoClassify !== false) {
    const guess = guessCategoryName(data.name);
    if (guess) {
      const { categoryId: cid } = await ensureCategoryByName(guess);
      categoryId = cid;
      autoCategorized = guess;
    }
  }
  const rec = {
    id: db.uuid(),
    name: (data.name || '').trim(),
    locationId: data.locationId || null,
    categoryId,
    tags: (data.tags || []).map(t => t.trim()).filter(Boolean),
    quantity: Number.isFinite(+data.quantity) ? Math.max(0, Math.round(+data.quantity)) : 1,
    note: (data.note || '').trim(),
    photoIds: data.photoIds || [],
    createdAt: now,
    updatedAt: now,
  };
  if (!rec.name) throw new Error('物品名称不能为空');
  await db.put('items', rec);
  store.items.push(rec);
  await touchRecentLocation(rec.locationId);
  await setMeta('lastLocationId', rec.locationId);
  await markDirty();
  // 用 Object.defineProperty 挂个不可枚举字段，供界面提示"已自动归为X"，且不会被 toPlain 写进库
  Object.defineProperty(rec, 'autoCategorized', { value: autoCategorized, enumerable: false });
  return rec;
}

export async function updateItem(id, patch) {
  const it = getItem(id);
  if (!it) throw new Error('物品不存在');
  const rec = { ...it, ...patch, id, updatedAt: Date.now() };
  if (!rec.name || !rec.name.trim()) throw new Error('物品名称不能为空');
  rec.name = rec.name.trim();
  await db.put('items', rec);
  Object.assign(it, rec);
  if ('locationId' in patch) {
    await touchRecentLocation(rec.locationId);
    await setMeta('lastLocationId', rec.locationId);
  }
  await markDirty();
  return it;
}

// 删物品：其照片记录由调用方先行 photos.deletePhotosByIds(it.photoIds) 清理（含字节统计），
// 这里只删物品本身（photos.js 依赖本模块，不能反向引用）
export async function deleteItem(id) {
  const it = getItem(id);
  if (!it) return;
  await db.del('items', id);
  const i = store.items.findIndex(x => x.id === id);
  if (i >= 0) store.items.splice(i, 1);
  await markDirty();
  return it;
}

/* ================= 搜索 =================
   多关键词空格分隔取 AND；打分：名称前缀 > 名称包含 > 标签/备注/分类/位置路径包含 */

export function searchItems({ q = '', categoryId = null, tag = null, hasPhoto = false } = {}) {
  let list = store.items;
  if (categoryId) list = list.filter(i => i.categoryId === categoryId);
  if (tag) list = list.filter(i => (i.tags || []).includes(tag));
  if (hasPhoto) list = list.filter(i => i.photoIds && i.photoIds.length);

  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  const pathCache = new Map();
  const pathOf = (locId) => {
    if (!locId) return '';
    if (!pathCache.has(locId)) pathCache.set(locId, locationPathText(locId).toLowerCase());
    return pathCache.get(locId);
  };

  const scored = [];
  for (const it of list) {
    const name = it.name.toLowerCase();
    const catName = it.categoryId ? (getCategory(it.categoryId)?.name || '').toLowerCase() : '';
    const note = (it.note || '').toLowerCase();
    const tags = (it.tags || []).map(t => t.toLowerCase());
    let total = 0, ok = true;
    for (const t of tokens) {
      let s = 0;
      if (name.startsWith(t)) s = 100;
      else if (name.includes(t)) s = 60;
      else if (tags.some(x => x.includes(t))) s = 25;
      else if (catName.includes(t) || note.includes(t) || pathOf(it.locationId).includes(t)) s = 15;
      if (!s) { ok = false; break; }
      total += s;
    }
    if (ok) scored.push([total, it]);
  }
  scored.sort((a, b) => b[0] - a[0] || b[1].updatedAt - a[1].updatedAt);
  return scored.map(x => x[1]);
}
