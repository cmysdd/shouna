// item-detail.js — 物品详情：大图、位置路径、数量快调、编辑/删除

import {
  getItem, deleteItem, updateItem, getCategory,
  locationPath, locationPathText,
} from '../store.js';
import { deletePhotosByIds } from '../photos.js';
import { toast, confirmDialog, fmtDate, homeFilters } from '../ui.js';
import * as router from '../router.js';
import { route } from '../router.js';

const { computed, ref } = Vue;

export default {
  name: 'ItemDetailView',
  setup() {
    const id = route.params.id;
    const item = computed(() => getItem(id));
    const showFull = ref(false);

    const cat = computed(() => item.value && item.value.categoryId ? getCategory(item.value.categoryId) : null);
    const path = computed(() => item.value && item.value.locationId ? locationPath(item.value.locationId) : []);

    if (!getItem(id)) {
      toast('物品不存在', { type: 'error' });
      router.replace('/');
    }

    async function changeQty(delta) {
      if (!item.value) return;
      const q = Math.max(0, item.value.quantity + delta);
      try { await updateItem(id, { quantity: q }); }
      catch (e) { toast('保存失败', { type: 'error' }); }
    }

    async function remove() {
      if (!item.value) return;
      const ok = await confirmDialog({
        title: '删除物品',
        message: `确定删除「${item.value.name}」吗？照片也会一并删除。`,
        okText: '删除', danger: true,
      });
      if (!ok) return;
      try {
        const photoIds = [...(item.value.photoIds || [])];
        await deletePhotosByIds(photoIds);
        await deleteItem(id);
        toast('已删除');
        router.back('/');
      } catch (e) {
        toast(e.message || '删除失败', { type: 'error' });
      }
    }

    function goLocation() {
      if (item.value && item.value.locationId) router.push('/locations/' + item.value.locationId);
    }
    function goTag(t) {
      homeFilters.tag = t;
      homeFilters.q = '';
      router.push('/');
    }

    return {
      item, cat, path, showFull, fmtDate,
      pathText: computed(() => item.value ? (locationPathText(item.value.locationId) || '未指定位置') : ''),
      changeQty, remove, goLocation, goTag,
      goBack: () => router.back('/'),
      goEdit: () => router.push('/item/' + id + '/edit'),
    };
  },
  template: `
    <div class="view view-detail" v-if="item">
      <div class="view-header">
        <button class="btn-text" @click="goBack">‹ 返回</button>
        <div class="view-title view-title-ellipsis">{{ item.name }}</div>
        <button class="btn-text" @click="goEdit">编辑</button>
      </div>

      <div class="detail-photo" v-if="item.photoIds && item.photoIds.length" @click="showFull = true">
        <photo-img :photo-id="item.photoIds[0]" kind="full" />
        <div class="detail-photo-hint">点击看大图</div>
      </div>

      <div class="detail-card">
        <div class="detail-name">
          {{ item.name }}
          <span v-if="cat" class="mini-chip"><category-icon :category="cat" :size="14" /> {{ cat.name }}</span>
        </div>

        <div class="detail-row detail-location" @click="goLocation">
          <span class="detail-row-label">位置</span>
          <span class="detail-row-value" :class="{ 'link': item.locationId }">
            📍 {{ pathText }} <span v-if="item.locationId">›</span>
          </span>
        </div>

        <div class="detail-row">
          <span class="detail-row-label">数量</span>
          <span class="detail-row-value">
            <span class="stepper stepper-inline">
              <button class="stepper-btn" @click="changeQty(-1)">−</button>
              <span class="stepper-num">{{ item.quantity }}</span>
              <button class="stepper-btn" @click="changeQty(1)">＋</button>
            </span>
          </span>
        </div>

        <div v-if="item.tags && item.tags.length" class="detail-row">
          <span class="detail-row-label">标签</span>
          <span class="detail-row-value chip-row">
            <span v-for="t in item.tags" :key="t" class="chip" @click="goTag(t)">#{{ t }}</span>
          </span>
        </div>

        <div v-if="item.note" class="detail-row">
          <span class="detail-row-label">备注</span>
          <span class="detail-row-value detail-note">{{ item.note }}</span>
        </div>

        <div class="detail-row detail-meta">
          <span>记录于 {{ fmtDate(item.createdAt) }}</span>
          <span v-if="item.updatedAt !== item.createdAt">更新于 {{ fmtDate(item.updatedAt) }}</span>
        </div>
      </div>

      <div class="detail-actions">
        <button class="btn-outline btn-block" @click="goEdit">✏️ 编辑</button>
        <button class="btn-danger-outline btn-block" @click="remove">🗑️ 删除</button>
      </div>

      <div v-if="showFull" class="lightbox" @click="showFull = false">
        <photo-img :photo-id="item.photoIds[0]" kind="full" />
        <div class="lightbox-hint">点击任意处关闭</div>
      </div>
    </div>
  `,
};
