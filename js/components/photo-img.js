// photo-img.js — 按 photoId 显示图片；objectURL 的获取/释放全部在组件生命周期内闭环

import { acquirePhotoURL, releasePhotoURL } from '../photos.js';

const { ref, watch, onBeforeUnmount } = Vue;

export default {
  name: 'PhotoImg',
  props: {
    photoId: { type: String, default: null },
    kind: { type: String, default: 'thumb' }, // 'thumb' | 'full'
  },
  setup(props) {
    const url = ref(null);
    let held = null; // {id, kind} 当前持有的引用

    function releaseHeld() {
      if (held) { releasePhotoURL(held.id, held.kind); held = null; }
    }

    async function load() {
      const id = props.photoId, kind = props.kind;
      releaseHeld();
      url.value = null;
      if (!id) return;
      const u = await acquirePhotoURL(id, kind);
      // 加载期间 props 可能已变化
      if (props.photoId !== id || props.kind !== kind) {
        if (u) releasePhotoURL(id, kind);
        return;
      }
      if (u) { held = { id, kind }; url.value = u; }
    }

    watch(() => [props.photoId, props.kind], load, { immediate: true });
    onBeforeUnmount(releaseHeld);
    return { url };
  },
  template: `
    <img v-if="url" :src="url" class="photo-img" :class="'photo-' + kind" alt="" />
    <div v-else class="photo-img photo-placeholder" :class="'photo-' + kind">📦</div>
  `,
};
