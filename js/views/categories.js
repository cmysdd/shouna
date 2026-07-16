// categories.js — 分类宫格 + 标签云，点击跳首页套用筛选；支持自定义 emoji / 上传图片当图标

import {
  store, sortedCategories, itemCountInCategory, allTags,
  addCategory, updateCategory, deleteCategory, getCategory,
} from '../store.js';
import { processPhotoFile, deletePhotosByIds } from '../photos.js';
import { toast, confirmDialog, homeFilters, clearFilters } from '../ui.js';
import * as router from '../router.js';

const { ref, computed, reactive, nextTick } = Vue;

// 分组的备选 emoji（大幅扩充，覆盖常见家庭物品类别）
const ICON_GROUPS = [
  ['衣物鞋帽', ['👕','👔','👗','👖','🧥','🧦','🧤','🧣','👚','👘','🩳','🩲','👟','👞','👠','🥿','🥾','👢','🧢','🎩','👑','👜','👛','🎒','👝','🕶️','👓','💍','⌚']],
  ['药品健康', ['💊','💉','🩹','🩺','🌡️','🧴','🧪','🩻','😷','🦷','🧬','⚕️','🩼']],
  ['工具五金', ['🔧','🔨','🪛','🪚','⚙️','🔩','🪝','⛏️','🧰','🪜','🔗','🧲','⚒️','🛠️','🗜️']],
  ['文件证件', ['📄','📁','📂','🗂️','📋','📇','🗃️','🗄️','📑','🔖','📌','📎','🖇️','✏️','🖊️','🔑','🗝️','💳','🪪','📜']],
  ['电子数码', ['🔌','🔋','💻','🖥️','⌨️','🖱️','📱','☎️','📷','📸','🎥','📹','🎧','🔊','🎙️','💾','💿','🖨️','🕹️','📺','📻','🧮','💡','🔦']],
  ['厨房餐具', ['🍳','🍴','🥄','🔪','🥢','🍽️','🥣','🫕','🍶','🫖','🧉','☕','🥤','🧊','🧂','🥡','🧑‍🍳']],
  ['清洁日用', ['🧹','🧺','🧻','🧼','🧽','🪣','🚿','🛁','🪥','🪒','🧴','🗑️','♻️','🧯']],
  ['母婴玩具', ['🧸','🍼','🪀','🎈','🎏','🪁','🧩','🎲','♟️','🎯','🎨','🖍️','🪆']],
  ['文体娱乐', ['📚','📖','📕','📗','📘','🎸','🎹','🎺','🎻','🥁','🎮','⚽','🏀','🏓','🏸','🎾','⛳','🎽','🧗','🏕️','🎣','🎿']],
  ['家居杂物', ['📦','🎁','🕯️','🖼️','🪞','🛋️','🛏️','🚪','🪟','🧵','🧶','📏','📐','🔒','🌂','☂️','🧳','⏰','🔔','🏷️','⭐','❤️','🌸','🐾']],
];

export default {
  name: 'CategoriesView',
  setup() {
    const cats = computed(() => sortedCategories());
    const tags = computed(() => allTags());
    const manage = ref(false);
    const editorOpen = ref(false);
    const iconInput = ref(null);
    const processing = ref(false);
    // editor.iconPhotoId 为草稿态；若是本次新上传但未保存，记在 pendingPhotoId 里以便清理
    const editor = reactive({ id: null, name: '', icon: '🏷️', iconPhotoId: null });
    let pendingPhotoId = null;      // 本次编辑新上传、尚未保存的图片
    let originalPhotoId = null;     // 打开编辑器时该分类原有的图片

    function openFilter(catId) {
      clearFilters();
      homeFilters.categoryId = catId;
      router.push('/');
    }
    function openTag(tag) {
      clearFilters();
      homeFilters.tag = tag;
      router.push('/');
    }

    function newCat() {
      editor.id = null; editor.name = ''; editor.icon = '🏷️'; editor.iconPhotoId = null;
      pendingPhotoId = null; originalPhotoId = null;
      editorOpen.value = true;
    }
    function editCat(c) {
      editor.id = c.id; editor.name = c.name; editor.icon = c.icon || '🏷️'; editor.iconPhotoId = c.iconPhotoId || null;
      pendingPhotoId = null; originalPhotoId = c.iconPhotoId || null;
      editorOpen.value = true;
    }

    function pickEmoji(ic) {
      editor.icon = ic;
      editor.iconPhotoId = null; // 选 emoji 即放弃图片图标
    }

    async function onIconFile(e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      processing.value = true;
      try {
        const newId = await processPhotoFile(file);
        // 替换上一张未保存的临时图
        if (pendingPhotoId && pendingPhotoId !== originalPhotoId) {
          await deletePhotosByIds([pendingPhotoId]);
        }
        pendingPhotoId = newId;
        editor.iconPhotoId = newId;
      } catch (err) {
        const msg = (err && err.name === 'QuotaExceededError')
          ? '存储空间不足，请清理设备空间后重试' : (err.message || '图片处理失败');
        toast(msg, { type: 'error', duration: 3000 });
      } finally {
        processing.value = false;
      }
    }

    async function useEmojiInstead() {
      // 放弃图片、回到 emoji：删掉本次新上传的临时图
      if (pendingPhotoId && pendingPhotoId !== originalPhotoId) {
        await deletePhotosByIds([pendingPhotoId]);
        pendingPhotoId = null;
      }
      editor.iconPhotoId = null;
    }

    async function saveCat() {
      const name = editor.name.trim();
      if (!name) { toast('请填写分类名称'); return; }
      try {
        if (editor.id) {
          await updateCategory(editor.id, { name, icon: editor.icon, iconPhotoId: editor.iconPhotoId });
          // 若换掉/移除了原图片，删除旧图
          if (originalPhotoId && originalPhotoId !== editor.iconPhotoId) {
            await deletePhotosByIds([originalPhotoId]);
          }
        } else {
          await addCategory(name, editor.icon, editor.iconPhotoId);
        }
        pendingPhotoId = null;
        editorOpen.value = false;
        toast('已保存');
      } catch (e) { toast(e.message || '保存失败', { type: 'error' }); }
    }

    async function cancelEdit() {
      // 丢弃本次新上传但未保存的图片
      if (pendingPhotoId && pendingPhotoId !== originalPhotoId) {
        await deletePhotosByIds([pendingPhotoId]);
        pendingPhotoId = null;
      }
      editorOpen.value = false;
    }

    async function removeCat(c) {
      const n = itemCountInCategory(c.id);
      const ok = await confirmDialog({
        title: '删除分类',
        message: n ? `「${c.name}」下有 ${n} 件物品，删除后这些物品将变为「未分类」。确定删除？`
                   : `确定删除分类「${c.name}」吗？`,
        okText: '删除', danger: true,
      });
      if (!ok) return;
      try {
        const { orphanPhotoId } = await deleteCategory(c.id);
        if (orphanPhotoId) await deletePhotosByIds([orphanPhotoId]);
        toast('已删除');
      } catch (e) { toast(e.message || '删除失败', { type: 'error' }); }
    }

    // 编辑器里预览用的临时分类对象（喂给 category-icon 组件）
    const editorPreview = computed(() => ({ icon: editor.icon, iconPhotoId: editor.iconPhotoId }));

    return {
      cats, tags, manage, editorOpen, editor, editorPreview,
      ICON_GROUPS, iconInput, processing,
      count: itemCountInCategory,
      openFilter, openTag, newCat, editCat, pickEmoji, onIconFile,
      useEmojiInstead, saveCat, cancelEdit, removeCat,
    };
  },
  template: `
    <div class="view view-categories">
      <div class="view-header">
        <span class="header-spacer"></span>
        <div class="view-title">分类与标签</div>
        <button class="btn-text" @click="manage = !manage">{{ manage ? '完成' : '管理' }}</button>
      </div>

      <div class="section-label">分类</div>
      <div class="cat-grid">
        <div v-for="c in cats" :key="c.id" class="cat-tile" @click="manage ? editCat(c) : openFilter(c.id)">
          <div class="cat-icon"><category-icon :category="c" :size="30" /></div>
          <div class="cat-name">{{ c.name }}</div>
          <div class="cat-count">{{ count(c.id) }} 件</div>
          <button v-if="manage" class="cat-del" @click.stop="removeCat(c)">×</button>
        </div>
        <div class="cat-tile cat-tile-add" @click="newCat">
          <div class="cat-icon">＋</div>
          <div class="cat-name">新建分类</div>
        </div>
      </div>
      <div class="hint-text" v-if="!manage">点分类可筛选物品；点右上「管理」可改名、换图标或删除。</div>

      <div class="section-label">标签{{ tags.length ? '（' + tags.length + '）' : '' }}</div>
      <div v-if="tags.length" class="tag-cloud">
        <span v-for="t in tags" :key="t.tag" class="chip" @click="openTag(t.tag)">
          #{{ t.tag }} <span class="tag-count">{{ t.count }}</span>
        </span>
      </div>
      <div v-else class="hint-text">给物品加标签后，会自动汇总到这里。</div>

      <!-- 分类编辑弹层 -->
      <div v-if="editorOpen" class="sheet-mask" @click.self="cancelEdit">
        <div class="sheet sheet-auto">
          <div class="sheet-header">
            <button class="btn-text" @click="cancelEdit">取消</button>
            <div class="sheet-title">{{ editor.id ? '编辑分类' : '新建分类' }}</div>
            <button class="btn-text btn-primary-text" @click="saveCat">保存</button>
          </div>
          <div class="sheet-body">
            <div class="field">
              <label class="field-label">名称</label>
              <input v-model="editor.name" class="input input-lg" placeholder="分类名称，如：护肤品" />
            </div>

            <div class="field">
              <label class="field-label">图标预览</label>
              <div class="icon-preview-row">
                <div class="icon-preview">
                  <span v-if="processing" class="icon-preview-loading">…</span>
                  <category-icon v-else :category="editorPreview" :size="48" />
                </div>
                <div class="icon-preview-actions">
                  <input ref="iconInput" type="file" accept="image/*" hidden @change="onIconFile" />
                  <button class="btn-mini" @click="iconInput.click()">📷 用自己的图片</button>
                  <button v-if="editor.iconPhotoId" class="btn-mini" @click="useEmojiInstead">改用下方图标</button>
                </div>
              </div>
            </div>

            <div class="field">
              <label class="field-label">选个图标</label>
              <div class="icon-groups">
                <div v-for="grp in ICON_GROUPS" :key="grp[0]" class="icon-group">
                  <div class="icon-group-title">{{ grp[0] }}</div>
                  <div class="icon-grid">
                    <span v-for="ic in grp[1]" :key="ic" class="icon-choice"
                          :class="{ 'icon-on': !editor.iconPhotoId && editor.icon === ic }"
                          @click="pickEmoji(ic)">{{ ic }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
};
