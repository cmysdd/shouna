// locations.js — 位置浏览与管理：两种视图（树形全景图 / 钻取列表），管理态可增删改、调序、改层级

import {
  store, setMeta, getLocation, childrenOf, locationPath, itemsAt, itemCountInSubtree, locationPathText,
  addLocation, renameLocation, moveLocation, deleteLocation, reparentLocation, subtreeIds,
  COMMON_ROOMS, createRooms,
} from '../store.js';
import { toast, confirmDialog } from '../ui.js';
import * as router from '../router.js';
import { route } from '../router.js';

const { ref, computed, reactive } = Vue;

export default {
  name: 'LocationsView',
  setup() {
    // 视图模式：tree（默认，树形全景）| list（钻取列表）。持久化，避免钻取导致组件重建后重置。
    const viewMode = ref(store.meta.locViewMode || 'tree');
    function setView(mode) {
      viewMode.value = mode;
      setMeta('locViewMode', mode);
    }
    const expanded = reactive({}); // 树形展开状态 { [id]: true }
    function toggleExpand(id) { expanded[id] = !expanded[id]; }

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

    // 移动位置：选中要移动的节点，打开位置选择器挑新上级
    const movingId = ref(null);
    const showMovePicker = computed(() => movingId.value !== null);

    // 路由参数指向已删除的位置时回根
    if (route.params.id && !getLocation(route.params.id)) {
      router.replace('/locations');
    }

    const isEmptyRoot = computed(() => store.locations.length === 0);
    const roomPick = reactive(Object.fromEntries(COMMON_ROOMS.map(r => [r, ['客厅', '卧室', '厨房', '卫生间'].includes(r)])));

    async function quickCreateRooms() {
      const names = COMMON_ROOMS.filter(r => roomPick[r]);
      if (!names.length) { toast('请至少勾选一个房间'); return; }
      await createRooms(names);
      toast(`已创建 ${names.length} 个房间`);
    }

    function drill(loc) { router.push('/locations/' + loc.id); }
    function goCrumb(loc) { router.push(loc ? '/locations/' + loc.id : '/locations'); }

    // 树形里点节点名：非管理态钻进去看，管理态展开/收起
    function onTreeTap(loc) {
      if (manage.value) toggleExpand(loc.id);
      else router.push('/locations/' + loc.id);
    }

    // —— 思维导图交互 ——
    const selectedNodeId = ref(null);
    const selectedNode = computed(() =>
      selectedNodeId.value ? getLocation(selectedNodeId.value) : null);

    // 看某位置里的物品（底部弹出面板，不跳页、不打断导图）
    const peekId = ref(null);
    const peekLoc = computed(() => peekId.value ? getLocation(peekId.value) : null);
    const peekItems = computed(() =>
      peekId.value ? itemsAt(peekId.value).sort((a, b) => b.updatedAt - a.updatedAt) : []);
    const peekSubCount = computed(() =>
      peekId.value ? childrenOf(peekId.value).length : 0);
    function openPeek(node) { if (!node.isHome) peekId.value = node.id; }
    function closePeek() { peekId.value = null; }
    async function addHere() {
      // 去添加页，并把该位置设为默认位置
      const id = peekId.value;
      peekId.value = null;
      await setMeta('lastLocationId', id);
      router.push('/add');
    }

    // 非管理态点节点：有子级则展开/收起；叶子（最外层）则弹出物品面板；「家」节点忽略
    function onMapTap(node) {
      if (node.isHome) return;
      if (node.hasKids) toggleExpand(node.id);
      else openPeek(node);
    }
    // 管理态点节点：选中它（再点一次同一个可展开/收起）；「家」节点忽略
    function onMapSelect(node) {
      if (node.isHome) { selectedNodeId.value = null; return; }
      if (selectedNodeId.value === node.id && node.hasKids) { toggleExpand(node.id); return; }
      selectedNodeId.value = node.id;
    }

    async function createSub(parentId) {
      const name = newName.value.trim();
      if (!name) { adding.value = false; return; }
      try {
        await addLocation(parentId, name);
        newName.value = '';
        adding.value = false;
        toast(`已创建「${name}」`);
      } catch (e) { toast(e.message || '创建失败', { type: 'error' }); }
    }

    // 树形/列表通用：给某节点加子位置（用 prompt 式行内输入太碎，这里用 confirm 输入弹层替代——简单起见用浏览器无关的行内提示）
    const addingUnder = ref(null); // 正在给哪个节点加子位置
    const addUnderName = ref('');
    function startAddUnder(loc) { addingUnder.value = loc ? loc.id : null; addUnderName.value = ''; }
    async function confirmAddUnder() {
      const name = addUnderName.value.trim();
      if (!name) { addingUnder.value = false; return; }
      try {
        await addLocation(addingUnder.value, name);
        toast(`已创建「${name}」`);
        if (addingUnder.value) expanded[addingUnder.value] = true;
        addingUnder.value = null; addUnderName.value = '';
      } catch (e) { toast(e.message || '创建失败', { type: 'error' }); }
    }

    function startRename(loc) { renaming.id = loc.id; renaming.name = loc.name; }
    async function confirmRename() {
      if (renaming.name.trim()) await renameLocation(renaming.id, renaming.name);
      renaming.id = null;
    }

    // —— 移动位置层级 ——
    function startMove(loc) { movingId.value = loc.id; }
    async function onMovePick(newParentId) {
      const id = movingId.value;
      movingId.value = null;
      if (!id) return;
      try {
        await reparentLocation(id, newParentId);
        const to = newParentId ? locationPathText(newParentId) : '顶层';
        toast(`已移动到 ${to}`);
        if (newParentId) expanded[newParentId] = true;
      } catch (e) { toast(e.message || '移动失败', { type: 'error', duration: 3000 }); }
    }
    function cancelMove() { movingId.value = null; }

    async function remove(loc) {
      try {
        const subs = childrenOf(loc.id).length;
        const count = itemCountInSubtree(loc.id);
        if (subs > 0 || count > 0) {
          toast(`「${loc.name}」下还有 ${count} 件物品、${subs} 个子位置，无法删除`, { type: 'error', duration: 3000 });
          return;
        }
        const ok = await confirmDialog({
          title: '删除位置', message: `确定删除「${loc.name}」吗？`, okText: '删除', danger: true,
        });
        if (!ok) return;
        await deleteLocation(loc.id);
        if (selectedNodeId.value === loc.id) selectedNodeId.value = null;
        toast('已删除');
      } catch (e) { toast(e.message || '删除失败', { type: 'error', duration: 3000 }); }
    }

    return {
      viewMode, setView, expanded, toggleExpand,
      selectedNodeId, selectedNode, onMapTap, onMapSelect,
      peekId, peekLoc, peekItems, peekSubCount, openPeek, closePeek, addHere,
      currentId, current, children, crumbs, hereItems,
      manage, adding, newName, renaming, isEmptyRoot, roomPick,
      COMMON_ROOMS, quickCreateRooms,
      addingUnder, addUnderName, startAddUnder, confirmAddUnder,
      movingId, showMovePicker, startMove, onMovePick, cancelMove,
      drill, goCrumb, onTreeTap, createSub, startRename, confirmRename, remove,
      move: (loc, dir) => moveLocation(loc.id, dir),
      countIn: itemCountInSubtree,
      pathText: locationPathText,
      goBack: () => router.back('/locations'),
    };
  },
  template: `
    <div class="view view-locations">
      <div class="view-header">
        <button v-if="currentId && viewMode==='list'" class="btn-text" @click="goBack">‹ 返回</button>
        <span v-else class="header-spacer"></span>
        <div class="view-title">{{ (viewMode==='list' && current) ? current.name : '位置' }}</div>
        <button class="btn-text" @click="manage = !manage">{{ manage ? '完成' : '管理' }}</button>
      </div>

      <!-- 视图切换 + 提示 -->
      <div v-if="!isEmptyRoot" class="loc-viewbar">
        <div class="seg">
          <button class="seg-btn" :class="{ 'seg-on': viewMode==='tree' }" @click="setView('tree')">🧠 导图</button>
          <button class="seg-btn" :class="{ 'seg-on': viewMode==='list' }" @click="setView('list')">📂 逐层看</button>
        </div>
        <span v-if="manage" class="loc-manage-hint">管理中：可加子位置、移动层级、改名、删除</span>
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

      <!-- ===== 思维导图全景视图 ===== -->
      <template v-else-if="viewMode==='tree'">
        <div class="map-hint">👆 有＋/−的点一下展开收起；最外层的点一下看物品；点彩色数字也能看物品</div>
        <location-map :expanded="expanded" :manage="manage" :selected-id="selectedNodeId"
          @tap="onMapTap" @select="onMapSelect" @peek="openPeek" />

        <!-- 管理态：选中节点后的操作条 -->
        <div v-if="manage && selectedNode" class="map-actionbar">
          <div class="map-actionbar-title">📁 {{ selectedNode.name }}</div>
          <div class="map-actionbar-btns">
            <button class="btn-mini" @click="startAddUnder(selectedNode)">＋子位置</button>
            <button class="btn-mini" @click="startMove(selectedNode)">移动</button>
            <button class="btn-mini" @click="startRename(selectedNode)">改名</button>
            <button class="btn-mini btn-danger-mini" @click="remove(selectedNode)">删除</button>
          </div>
        </div>
        <div v-if="manage && !selectedNode" class="picker-add">
          <button class="btn-text btn-add" @click="startAddUnder(null)">＋ 添加房间</button>
        </div>

        <!-- 行内：给某节点加子位置 -->
        <div v-if="addingUnder !== null" class="tree-add-inline">
          <input v-model="addUnderName" class="input"
                 :placeholder="addingUnder ? '子位置名，如：第二个抽屉' : '房间名，如：卧室'"
                 @keydown.enter="confirmAddUnder" />
          <button class="btn-mini btn-primary" @click="confirmAddUnder">创建</button>
          <button class="btn-mini" @click="addingUnder=null">取消</button>
        </div>

        <!-- 行内改名 -->
        <div v-if="renaming.id" class="tree-add-inline">
          <input v-model="renaming.name" class="input" placeholder="新名称" @keydown.enter="confirmRename" />
          <button class="btn-mini btn-primary" @click="confirmRename">确定</button>
          <button class="btn-mini" @click="renaming.id=null">取消</button>
        </div>
      </template>

      <!-- ===== 钻取列表视图 ===== -->
      <template v-else>
        <div v-if="crumbs.length" class="crumbs">
          <span class="crumb" @click="goCrumb(null)">全部</span>
          <template v-for="c in crumbs" :key="c.id">
            <span class="crumb-sep">›</span>
            <span class="crumb" :class="{ 'crumb-cur': c.id === currentId }" @click="goCrumb(c)">{{ c.name }}</span>
          </template>
        </div>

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
                <button class="btn-mini" @click.stop="startMove(c)">移动</button>
                <button class="btn-mini" @click.stop="startRename(c)">改名</button>
                <button class="btn-mini btn-danger-mini" @click.stop="remove(c)">删</button>
              </div>
            </template>
          </div>

          <div class="picker-add">
            <template v-if="adding">
              <input v-model="newName" type="text" class="input"
                     :placeholder="current ? '如：第二个抽屉' : '如：卧室'" @keydown.enter="createSub(currentId)" />
              <button class="btn-mini btn-primary" @click="createSub(currentId)">创建</button>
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

      <!-- 移动位置：选新上级 -->
      <location-picker v-if="showMovePicker" @select="onMovePick" @close="cancelMove" />

      <!-- 看某位置里的物品（导图点叶子/数字角标弹出） -->
      <div v-if="peekLoc" class="sheet-mask" @click.self="closePeek">
        <div class="sheet sheet-auto">
          <div class="sheet-header">
            <button class="btn-text" @click="closePeek">关闭</button>
            <div class="sheet-title view-title-ellipsis">📍 {{ pathText(peekId) }}</div>
            <span class="sheet-header-spacer"></span>
          </div>
          <div class="sheet-body">
            <template v-if="peekItems.length">
              <div class="section-label">直接放在这里的物品（{{ peekItems.length }}）</div>
              <item-card v-for="it in peekItems" :key="it.id" :item="it" />
            </template>
            <div v-else class="loc-empty-hint">
              这里还没有直接放的物品{{ peekSubCount ? '（里面的 ' + peekSubCount + ' 个子位置里可能有，点导图上的子节点看）' : '' }}。
            </div>
            <button class="btn-primary btn-block" @click="addHere">＋ 把物品放到这里</button>
          </div>
        </div>
      </div>
    </div>
  `,
};
