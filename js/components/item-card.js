// item-card.js — 物品卡片（首页列表、位置视图共用）

import { locationPathText, getCategory } from '../store.js';
import * as router from '../router.js';

const { computed } = Vue;

export default {
  name: 'ItemCard',
  props: { item: { type: Object, required: true } },
  setup(props) {
    const pathText = computed(() => locationPathText(props.item.locationId) || '未指定位置');
    const cat = computed(() => props.item.categoryId ? getCategory(props.item.categoryId) : null);
    const open = () => router.push('/item/' + props.item.id);
    return { pathText, cat, open };
  },
  template: `
    <div class="item-card" @click="open">
      <photo-img :photo-id="item.photoIds && item.photoIds[0]" kind="thumb" />
      <div class="item-card-body">
        <div class="item-card-name">
          {{ item.name }}
          <span v-if="item.quantity !== 1" class="qty-badge">×{{ item.quantity }}</span>
        </div>
        <div class="item-card-path">📍 {{ pathText }}</div>
        <div v-if="cat || (item.tags && item.tags.length)" class="item-card-tags">
          <span v-if="cat" class="mini-chip"><category-icon :category="cat" :size="13" /> {{ cat.name }}</span>
          <span v-for="t in (item.tags || []).slice(0, 3)" :key="t" class="mini-chip">#{{ t }}</span>
        </div>
      </div>
      <div class="item-card-arrow">›</div>
    </div>
  `,
};
