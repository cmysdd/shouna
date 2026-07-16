// add-edit.js — 添加/编辑物品（同一组件两种模式）
// 录入流按「拍照 → 起名 → 选位置 → 保存」设计；保存后保留位置和分类，直接录下一件。

import {
  store, addItem, updateItem, getItem,
  locationPathText, sortedCategories, getLocation,
} from '../store.js';
import { processPhotoFile, deletePhotosByIds } from '../photos.js';
import { toast } from '../ui.js';
import * as router from '../router.js';
import { route } from '../router.js';

const { reactive, ref, computed, onBeforeUnmount, nextTick } = Vue;

export default {
  name: 'AddEditView',
  setup() {
    const isEdit = route.name === 'edit';
    const editing = isEdit ? getItem(route.params.id) : null;
    if (isEdit && !editing) {
      toast('物品不存在', { type: 'error' });
      router.replace('/');
    }
    const originalPhotoId = editing ? (editing.photoIds[0] || null) : null;

    const draft = reactive({
      name: editing ? editing.name : '',
      locationId: editing ? editing.locationId : (store.meta.lastLocationId || null),
      categoryId: editing ? editing.categoryId : null,
      tags: editing ? [...(editing.tags || [])] : [],
      quantity: editing ? editing.quantity : 1,
      note: editing ? editing.note : '',
      photoId: originalPhotoId,
    });

    const moreOpen = ref(isEdit);
    const processing = ref(false);
    const saving = ref(false);
    const showPicker = ref(false);
    const nameInput = ref(null);
    const cameraInput = ref(null);
    const galleryInput = ref(null);

    // 本次会话新拍、尚未随物品保存的照片；离开页面时清掉，避免孤儿照片
    const pending = new Set();

    const pathText = computed(() =>
      draft.locationId && getLocation(draft.locationId)
        ? locationPathText(draft.locationId)
        : '');

    async function onFile(e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = ''; // 允许重复选择同一张
      if (!file) return;
      processing.value = true;
      try {
        const newId = await processPhotoFile(file);
        // 替换本会话里上一张未保存的
        if (draft.photoId && pending.has(draft.photoId)) {
          await deletePhotosByIds([draft.photoId]);
          pending.delete(draft.photoId);
        }
        pending.add(newId);
        draft.photoId = newId;
        await nextTick();
        if (!draft.name && nameInput.value) nameInput.value.focus();
      } catch (err) {
        const msg = (err && err.name === 'QuotaExceededError')
          ? '存储空间不足，请清理设备空间后重试'
          : (err.message || '照片处理失败');
        toast(msg, { type: 'error', duration: 3000 });
      } finally {
        processing.value = false;
      }
    }

    async function removePhoto() {
      if (draft.photoId && pending.has(draft.photoId)) {
        await deletePhotosByIds([draft.photoId]);
        pending.delete(draft.photoId);
      }
      draft.photoId = null; // 编辑模式下的原图等保存时再删
    }

    function onPickLocation(id) {
      draft.locationId = id;
      showPicker.value = false;
    }

    function toggleCat(id) {
      draft.categoryId = draft.categoryId === id ? null : id;
    }

    async function save() {
      if (saving.value) return;
      if (!draft.name.trim()) {
        toast('请填写物品名称', { type: 'error' });
        if (nameInput.value) nameInput.value.focus();
        return;
      }
      saving.value = true;
      try {
        const photoIds = draft.photoId ? [draft.photoId] : [];
        if (isEdit) {
          await updateItem(editing.id, {
            name: draft.name, locationId: draft.locationId, categoryId: draft.categoryId,
            tags: draft.tags, quantity: draft.quantity, note: draft.note, photoIds,
          });
          if (originalPhotoId && originalPhotoId !== draft.photoId) {
            await deletePhotosByIds([originalPhotoId]);
          }
          pending.delete(draft.photoId);
          toast('已保存');
          router.back('/item/' + editing.id);
        } else {
          const rec = await addItem({ ...draft, photoIds });
          pending.delete(draft.photoId);
          const where = rec.locationId ? `已存入 ${locationPathText(rec.locationId)}` : '已保存（未指定位置）';
          toast(rec.autoCategorized ? `${where}（自动归为「${rec.autoCategorized}」）` : where,
            { duration: rec.autoCategorized ? 2600 : 2200 });
          // 连续录入：保留位置和分类，清空其余
          draft.name = '';
          draft.photoId = null;
          draft.tags = [];
          draft.quantity = 1;
          draft.note = '';
          await nextTick();
          if (nameInput.value) nameInput.value.focus();
        }
      } catch (err) {
        toast(err.message || '保存失败', { type: 'error', duration: 3000 });
      } finally {
        saving.value = false;
      }
    }

    onBeforeUnmount(async () => {
      const orphans = [...pending];
      if (orphans.length) {
        try { await deletePhotosByIds(orphans); } catch (e) { /* 忽略 */ }
      }
    });

    return {
      isEdit, draft, moreOpen, processing, saving, showPicker,
      nameInput, cameraInput, galleryInput, pathText,
      onFile, removePhoto, onPickLocation, toggleCat, save,
      cats: sortedCategories,
      goBack: () => router.back(),
      goHome: () => router.push('/'),
      incQty: () => { draft.quantity++; },
      decQty: () => { draft.quantity = Math.max(0, draft.quantity - 1); },
    };
  },
  template: `
    <div class="view view-add">
      <div class="view-header">
        <button v-if="isEdit" class="btn-text" @click="goBack">‹ 返回</button>
        <button v-else class="btn-text" @click="goHome">‹ 完成</button>
        <div class="view-title">{{ isEdit ? '编辑物品' : '记一件物品' }}</div>
        <span class="header-spacer"></span>
      </div>

      <div class="form">
        <!-- 照片 -->
        <div class="photo-section">
          <input ref="cameraInput" type="file" accept="image/*" capture="environment" hidden @change="onFile" />
          <input ref="galleryInput" type="file" accept="image/*" hidden @change="onFile" />
          <div v-if="processing" class="photo-preview photo-processing">处理中…</div>
          <div v-else-if="draft.photoId" class="photo-preview">
            <photo-img :photo-id="draft.photoId" kind="full" :key="draft.photoId" />
            <div class="photo-actions">
              <button class="btn-mini" @click="cameraInput.click()">重拍</button>
              <button class="btn-mini" @click="galleryInput.click()">换一张</button>
              <button class="btn-mini" @click="removePhoto">删除照片</button>
            </div>
          </div>
          <div v-else class="photo-buttons">
            <button class="photo-btn" @click="cameraInput.click()">📷<span>拍照</span></button>
            <button class="photo-btn" @click="galleryInput.click()">🖼️<span>从相册选</span></button>
          </div>
        </div>

        <!-- 名称 -->
        <div class="field">
          <label class="field-label">物品名称 *</label>
          <input ref="nameInput" v-model="draft.name" type="text" class="input input-lg"
                 placeholder="比如：冬被、体温计、螺丝刀" enterkeyhint="next"
                 @keydown.enter="save" />
        </div>

        <!-- 位置 -->
        <div class="field">
          <label class="field-label">存放位置</label>
          <button class="location-btn" @click="showPicker = true">
            <span v-if="pathText" class="location-btn-path">📍 {{ pathText }}</span>
            <span v-else class="location-btn-empty">点击选择位置…</span>
            <span class="location-btn-arrow">›</span>
          </button>
        </div>

        <!-- 更多信息 -->
        <button class="more-toggle" @click="moreOpen = !moreOpen">
          {{ moreOpen ? '▾' : '▸' }} 更多信息（分类、标签、数量、备注）
        </button>
        <div v-show="moreOpen" class="more-section">
          <div class="field">
            <label class="field-label">分类</label>
            <div class="chip-row">
              <span v-for="c in cats()" :key="c.id" class="chip"
                    :class="{ 'chip-on': draft.categoryId === c.id }" @click="toggleCat(c.id)">
                <category-icon :category="c" :size="15" /> {{ c.name }}
              </span>
            </div>
          </div>
          <div class="field">
            <label class="field-label">标签</label>
            <tag-input v-model="draft.tags" />
          </div>
          <div class="field">
            <label class="field-label">数量</label>
            <div class="stepper">
              <button class="stepper-btn" @click="decQty">−</button>
              <span class="stepper-num">{{ draft.quantity }}</span>
              <button class="stepper-btn" @click="incQty">＋</button>
            </div>
          </div>
          <div class="field">
            <label class="field-label">备注</label>
            <textarea v-model="draft.note" class="input" rows="2"
                      placeholder="比如：在最里面的黑色收纳箱"></textarea>
          </div>
        </div>
      </div>

      <div class="save-bar">
        <button class="btn-primary btn-lg btn-block" :disabled="saving || processing" @click="save">
          {{ saving ? '保存中…' : (isEdit ? '保存修改' : '保存') }}
        </button>
      </div>

      <location-picker v-if="showPicker" @select="onPickLocation" @close="showPicker = false" />
    </div>
  `,
};
