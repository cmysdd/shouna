// category-icon.js — 显示分类图标：有自定义图片则显示图片，否则显示 emoji
// 复用照片的 objectURL 引用计数缓存（acquire/release），分类少、缩略图共享，开销很小。

import { acquirePhotoURL, releasePhotoURL } from '../photos.js';

const { ref, watch, onBeforeUnmount, computed } = Vue;

export default {
  name: 'CategoryIcon',
  props: {
    category: { type: Object, default: null },
    size: { type: Number, default: 24 },
  },
  setup(props) {
    const url = ref(null);
    let held = null; // 当前持有引用的 photoId

    function release() {
      if (held) { releasePhotoURL(held, 'thumb'); held = null; }
    }
    async function load() {
      const pid = props.category && props.category.iconPhotoId;
      release();
      url.value = null;
      if (!pid) return;
      const u = await acquirePhotoURL(pid, 'thumb');
      // 加载期间分类可能已切换
      if (!props.category || props.category.iconPhotoId !== pid) {
        if (u) releasePhotoURL(pid, 'thumb');
        return;
      }
      if (u) { held = pid; url.value = u; }
    }

    watch(() => props.category && props.category.iconPhotoId, load, { immediate: true });
    onBeforeUnmount(release);

    const emoji = computed(() => (props.category && props.category.icon) || '🏷️');
    return { url, emoji };
  },
  template: `
    <img v-if="url" :src="url" class="cat-img-icon"
         :style="{ width: size + 'px', height: size + 'px' }" alt="" />
    <span v-else class="cat-emoji-icon" :style="{ fontSize: Math.round(size * 0.92) + 'px' }">{{ emoji }}</span>
  `,
};
