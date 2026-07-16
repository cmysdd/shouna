// home.js — 首页：搜索 + 筛选 chips + 物品列表

import { store, searchItems, sortedCategories, getCategory, setMeta } from '../store.js';
import { homeFilters, clearFilters, env } from '../ui.js';
import * as router from '../router.js';

const { ref, computed, watch } = Vue;

export default {
  name: 'HomeView',
  setup() {
    const qInput = ref(homeFilters.q);
    const debouncedQ = ref(homeFilters.q);
    let timer = null;
    watch(qInput, (v) => {
      clearTimeout(timer);
      timer = setTimeout(() => { debouncedQ.value = v; homeFilters.q = v; }, 150);
    });
    // 从分类/标签页跳回时同步外部改动
    watch(() => homeFilters.q, (v) => { if (v !== qInput.value) { qInput.value = v; debouncedQ.value = v; } });

    const results = computed(() => searchItems({
      q: debouncedQ.value,
      categoryId: homeFilters.categoryId,
      tag: homeFilters.tag,
      hasPhoto: homeFilters.hasPhoto,
    }));

    const activeCat = computed(() => homeFilters.categoryId ? getCategory(homeFilters.categoryId) : null);
    const hasFilter = computed(() => homeFilters.categoryId || homeFilters.tag || homeFilters.hasPhoto);
    const totalCount = computed(() => store.items.length);

    function resetFilters() { clearFilters(); qInput.value = ''; debouncedQ.value = ''; }

    // 备份提醒：有未备份改动 且 距上次备份超 30 天（或从未备份）
    const backupReminder = computed(() => {
      if (!store.meta.dirtySinceBackup) return false;
      if (store.items.length === 0) return false;
      const last = store.meta.lastBackupAt || 0;
      return Date.now() - last > 30 * 24 * 3600 * 1000;
    });

    const showInstallHint = computed(() => env.isIOS && !env.isStandalone && !store.meta.hideInstallHint);

    const showVoice = ref(false);

    return {
      qInput, results, activeCat, hasFilter, homeFilters, totalCount,
      resetFilters, backupReminder, showInstallHint,
      showVoice,
      dismissInstallHint: () => setMeta('hideInstallHint', true),
      goAdd: () => router.push('/add'),
      goSettings: () => router.push('/settings'),
      cats: sortedCategories,
    };
  },
  template: `
    <div class="view view-home">
      <div class="home-search">
        <div class="search-row">
          <div class="search-box">
            <span class="search-icon">🔍</span>
            <input v-model="qInput" type="search" class="search-input"
                   placeholder="搜索物品名、标签、位置…" enterkeyhint="search" />
            <button v-if="qInput" class="search-clear" @click="qInput=''">×</button>
          </div>
          <button class="voice-entry" @click="showVoice = true" title="语音记录">🎤</button>
        </div>
        <div v-if="hasFilter" class="active-filters">
          <span v-if="activeCat" class="chip chip-on" @click="homeFilters.categoryId=null">
            {{ activeCat.icon }} {{ activeCat.name }} ×
          </span>
          <span v-if="homeFilters.tag" class="chip chip-on" @click="homeFilters.tag=null">
            #{{ homeFilters.tag }} ×
          </span>
          <span v-if="homeFilters.hasPhoto" class="chip chip-on" @click="homeFilters.hasPhoto=false">
            有照片 ×
          </span>
          <button class="btn-text" @click="resetFilters">清除筛选</button>
        </div>
      </div>

      <div v-if="backupReminder" class="banner banner-warn" @click="goSettings">
        ⚠️ 距上次备份已超过 30 天，建议导出备份 ›
      </div>
      <div v-if="showInstallHint" class="banner banner-info">
        <span @click="goSettings">📲 建议把本页「添加到主屏幕」再使用，数据更安全（详见设置）</span>
        <button class="banner-close" @click="dismissInstallHint">×</button>
      </div>

      <div v-if="totalCount === 0" class="empty-state">
        <div class="empty-emoji">📦</div>
        <div class="empty-title">还没有记录任何物品</div>
        <div class="empty-desc">记下一件东西放在哪，以后一搜就能找到。</div>
        <button class="btn-primary btn-lg" @click="goAdd">＋ 记录第一件物品</button>
      </div>

      <div v-else-if="results.length === 0" class="empty-state">
        <div class="empty-emoji">🔍</div>
        <div class="empty-title">没有找到匹配的物品</div>
        <button class="btn-text" @click="resetFilters">清除搜索和筛选</button>
      </div>

      <div v-else class="item-list">
        <div class="list-count">{{ results.length }} 件物品</div>
        <item-card v-for="it in results" :key="it.id" :item="it" />
      </div>

      <voice-input v-if="showVoice" @close="showVoice = false" @done="showVoice = false" />
    </div>
  `,
};
