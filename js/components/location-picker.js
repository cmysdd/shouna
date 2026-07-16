// location-picker.js — 全屏位置选择器：钻取式浏览 + 最近使用 + 就地新建子位置

import {
  childrenOf, getLocation, locationPath, itemCountInSubtree,
  recentLocations, locationPathText, addLocation,
} from '../store.js';
import { toast } from '../ui.js';

const { ref, computed } = Vue;

export default {
  name: 'LocationPicker',
  emits: ['select', 'close'],
  setup(props, { emit }) {
    const currentId = ref(null); // null = 顶层（房间层）
    const newName = ref('');
    const adding = ref(false);

    const current = computed(() => currentId.value ? getLocation(currentId.value) : null);
    const children = computed(() => childrenOf(currentId.value));
    const crumbs = computed(() => currentId.value ? locationPath(currentId.value) : []);
    const recents = computed(() => currentId.value ? [] : recentLocations(3));

    function drill(loc) { currentId.value = loc.id; adding.value = false; }
    function up() {
      const cur = current.value;
      currentId.value = cur && cur.parentId ? cur.parentId : null;
    }
    function goCrumb(loc) { currentId.value = loc ? loc.id : null; }
    function pick(id) { emit('select', id); }

    async function createSub() {
      const name = newName.value.trim();
      if (!name) { adding.value = false; return; }
      try {
        const rec = await addLocation(currentId.value, name);
        newName.value = '';
        adding.value = false;
        toast(`已创建「${name}」`);
        // 常见场景：新建完就是要放这里，直接选中
        pick(rec.id);
      } catch (e) { toast(e.message || '创建失败', { type: 'error' }); }
    }

    return {
      currentId, current, children, crumbs, recents, newName, adding,
      drill, up, goCrumb, pick, createSub, pathText: locationPathText,
      countIn: itemCountInSubtree, hasKids: (id) => childrenOf(id).length > 0,
    };
  },
  template: `
    <div class="sheet-mask" @click.self="$emit('close')">
      <div class="sheet">
        <div class="sheet-header">
          <button class="btn-text" @click="$emit('close')">取消</button>
          <div class="sheet-title">选择位置</div>
          <span class="sheet-header-spacer"></span>
        </div>

        <div class="sheet-body">
          <div v-if="crumbs.length" class="crumbs">
            <span class="crumb" @click="goCrumb(null)">全部</span>
            <template v-for="c in crumbs" :key="c.id">
              <span class="crumb-sep">›</span>
              <span class="crumb" :class="{ 'crumb-cur': c.id === currentId }" @click="goCrumb(c)">{{ c.name }}</span>
            </template>
          </div>

          <div v-if="recents.length" class="picker-recent">
            <div class="section-label">最近使用</div>
            <div class="chip-row">
              <span v-for="r in recents" :key="r.id" class="chip" @click="pick(r.id)">
                📍 {{ pathText(r.id) }}
              </span>
            </div>
          </div>

          <div v-if="current" class="picker-row picker-here" @click="pick(current.id)">
            <span>✅ 就放在「{{ current.name }}」</span>
          </div>

          <div v-if="!children.length && !current" class="picker-empty">
            还没有位置。先在下面创建一个房间，比如「卧室」。
          </div>

          <div v-for="c in children" :key="c.id" class="picker-row">
            <div class="picker-row-main" @click="drill(c)">
              <span class="picker-name">{{ c.name }}</span>
              <span class="picker-sub">{{ countIn(c.id) ? countIn(c.id) + ' 件' : '' }}{{ hasKids(c.id) ? ' ›' : '' }}</span>
            </div>
            <button class="btn-mini" @click.stop="pick(c.id)">选这里</button>
          </div>

          <div class="picker-add">
            <template v-if="adding">
              <input v-model="newName" type="text" class="input"
                     :placeholder="current ? '在「' + current.name + '」里新建，如：第二个抽屉' : '新建房间，如：卧室'"
                     @keydown.enter="createSub" ref="addInput" />
              <button class="btn-mini btn-primary" @click="createSub">创建并选中</button>
            </template>
            <button v-else class="btn-text btn-add" @click="adding = true">
              ＋ {{ current ? '在「' + current.name + '」里新建子位置' : '新建房间' }}
            </button>
          </div>

          <div v-if="!current" class="picker-none">
            <button class="btn-text" @click="pick(null)">暂不指定位置</button>
          </div>
        </div>
      </div>
    </div>
  `,
};
