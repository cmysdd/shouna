// locations.js — 位置浏览与管理：钻取式（面包屑 + 子位置 + 本层物品），管理态增删改排序

import {
  store, getLocation, childrenOf, locationPath, itemsAt, itemCountInSubtree,
  addLocation, renameLocation, moveLocation, deleteLocation,
  COMMON_ROOMS, createRooms,
} from '../store.js';
import { toast, confirmDialog } from '../ui.js';
import * as router from '../router.js';
import { route } from '../router.js';

const { ref, computed, reactive } = Vue;

export default {
  name: 'LocationsView',
  setup() {
    const currentId = computed(() => route.params.id || null);
    const current = computed(() => currentId.value ? getLocation(currentId.value) : null);
    const children = computed(() => childrenOf(currentId.value));
    const crumbs = computed(() => currentId.value ? locationPath(currentId.value) : []);
    const hereItems = computed(() =>
      itemsAt(currentId.value).sort((a, b) => b.updatedAt - a.updatedAt));

    const manage = ref(false);
    const adding = ref(false);
    const newName = ref('');
    const renaming = reactive({ id: null, name: '' });

    // 路由参数指向已删除的位置时回根
    if (route.params.id && !getLocation(route.params.id)) {
      router.replace('/locations');
    }

    const isEmptyRoot = computed(() => !currentId.value && store.locations.length === 0);
    const roomPick = reactive(Object.fromEntries(COMMON_ROOMS.map(r => [r, ['客厅', '卧室', '厨房', '卫生间'].includes(r)])));

    async function quickCreateRooms() {
      const names = COMMON_ROOMS.filter(r => roomPick[r]);
      if (!names.length) { toast('请至少勾选一个房间'); return; }
      await createRooms(names);
      toast(`已创建 ${names.length} 个房间`);
    }

    function drill(loc) { router.push('/locations/' + loc.id); }
    function goCrumb(loc) { router.push(loc ? '/locations/' + loc.id : '/locations'); }

    async function createSub() {
      const name = newName.value.trim();
      if (!name) { adding.value = false; return; }
      try {
        await addLocation(currentId.value, name);
        newName.value = '';
        adding.value = false;
        toast(`已创建「${name}」`);
      } catch (e) { toast(e.message || '创建失败', { type: 'error' }); }
    }

    function startRename(loc) { renaming.id = loc.id; renaming.name = loc.name; }
    async function confirmRename() {
      if (renaming.name.trim()) await renameLocation(renaming.id, renaming.name);
      renaming.id = null;
    }

    async function remove(loc) {
      try {
        // 先试探删除保护，再弹确认
        const subs = childrenOf(loc.id).length;
        const count = itemCountInSubtree(loc.id);
        if (subs > 0 || count > 0) {
          toast(`「${loc.name}」下还有 ${count} 件物品、${subs} 个子位置，无法删除`, { type: 'error', duration: 3000 });
          return;
        }
        const ok = await confirmDialog({
          title: '删除位置',
          message: `确定删除「${loc.name}」吗？`,
          okText: '删除', danger: true,
        });
        if (!ok) return;
        await deleteLocation(loc.id);
        toast('已删除');
      } catch (e) { toast(e.message || '删除失败', { type: 'error', duration: 3000 }); }
    }

    return {
      currentId, current, children, crumbs, hereItems,
      manage, adding, newName, renaming, isEmptyRoot, roomPick,
      COMMON_ROOMS, quickCreateRooms,
      drill, goCrumb, createSub, startRename, confirmRename, remove,
      move: (loc, dir) => moveLocation(loc.id, dir),
      countIn: itemCountInSubtree,
      goBack: () => router.back('/locations'),
    };
  },
  template: `
    <div class="view view-locations">
      <div class="view-header">
        <button v-if="currentId" class="btn-text" @click="goBack">‹ 返回</button>
        <span v-else class="header-spacer"></span>
        <div class="view-title">{{ current ? current.name : '位置' }}</div>
        <button class="btn-text" @click="manage = !manage">{{ manage ? '完成' : '管理' }}</button>
      </div>

      <div v-if="crumbs.length" class="crumbs">
        <span class="crumb" @click="goCrumb(null)">全部</span>
        <template v-for="c in crumbs" :key="c.id">
          <span class="crumb-sep">›</span>
          <span class="crumb" :class="{ 'crumb-cur': c.id === currentId }" @click="goCrumb(c)">{{ c.name }}</span>
        </template>
      </div>

      <!-- 首次使用：一键创建常用房间 -->
      <div v-if="isEmptyRoot" class="empty-state">
        <div class="empty-emoji">🏠</div>
        <div class="empty-title">先创建家里的房间</div>
        <div class="empty-desc">勾选你家有的房间，一键创建：</div>
        <div class="chip-row chip-row-center">
          <span v-for="r in COMMON_ROOMS" :key="r" class="chip"
                :class="{ 'chip-on': roomPick[r] }" @click="roomPick[r] = !roomPick[r]">{{ r }}</span>
        </div>
        <button class="btn-primary btn-lg" @click="quickCreateRooms">一键创建</button>
      </div>

      <template v-else>
        <div class="loc-list">
          <div v-for="c in children" :key="c.id" class="loc-row">
            <template v-if="renaming.id === c.id">
              <input v-model="renaming.name" class="input" @keydown.enter="confirmRename" />
              <button class="btn-mini btn-primary" @click="confirmRename">确定</button>
            </template>
            <template v-else>
              <div class="loc-row-main" @click="drill(c)">
                <span class="loc-name">📁 {{ c.name }}</span>
                <span class="loc-sub">{{ countIn(c.id) ? countIn(c.id) + ' 件' : '' }} ›</span>
              </div>
              <div v-if="manage" class="loc-tools">
                <button class="btn-mini" @click.stop="move(c, -1)">↑</button>
                <button class="btn-mini" @click.stop="move(c, 1)">↓</button>
                <button class="btn-mini" @click.stop="startRename(c)">改名</button>
                <button class="btn-mini btn-danger-mini" @click.stop="remove(c)">删除</button>
              </div>
            </template>
          </div>

          <div class="picker-add">
            <template v-if="adding">
              <input v-model="newName" type="text" class="input"
                     :placeholder="current ? '如：第二个抽屉' : '如：卧室'" @keydown.enter="createSub" />
              <button class="btn-mini btn-primary" @click="createSub">创建</button>
            </template>
            <button v-else class="btn-text btn-add" @click="adding = true">
              ＋ {{ current ? '添加子位置' : '添加房间' }}
            </button>
          </div>
        </div>

        <div v-if="hereItems.length" class="loc-items">
          <div class="section-label">{{ current ? '直接放在「' + current.name + '」的物品' : '未细分位置的物品' }}（{{ hereItems.length }}）</div>
          <item-card v-for="it in hereItems" :key="it.id" :item="it" />
        </div>
        <div v-else-if="current && !children.length" class="loc-empty-hint">
          这里还没有物品。添加物品时选择这个位置即可。
        </div>
      </template>
    </div>
  `,
};
