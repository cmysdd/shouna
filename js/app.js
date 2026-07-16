// app.js — 创建 Vue 应用、装配路由与视图、启动流程

import { store, initStore } from './store.js';
import { route, initRouter, push } from './router.js';
import {
  toasts, confirmState, resolveConfirm, busyState, env,
} from './ui.js';

import PhotoImg from './components/photo-img.js';
import ItemCard from './components/item-card.js';
import TagInput from './components/tag-input.js';
import LocationPicker from './components/location-picker.js';
import CategoryIcon from './components/category-icon.js';
import VoiceInput from './components/voice-input.js';
import LocationTree from './components/location-tree.js';
import LocationMap from './components/location-map.js';

import HomeView from './views/home.js';
import AddEditView from './views/add-edit.js';
import ItemDetailView from './views/item-detail.js';
import LocationsView from './views/locations.js';
import CategoriesView from './views/categories.js';
import SettingsView from './views/settings.js';

const { createApp, computed, ref, h } = Vue;

const VIEWS = {
  home: HomeView,
  add: AddEditView,
  edit: AddEditView,
  item: ItemDetailView,
  locations: LocationsView,
  categories: CategoriesView,
  settings: SettingsView,
};

const App = {
  setup() {
    const currentView = computed(() => VIEWS[route.name] || HomeView);
    // key 让切换路由时重建视图组件（add/edit 复用同组件但需重置状态）
    const viewKey = computed(() => route.name + ':' + (route.params.id || ''));

    const activeTab = computed(() => {
      if (route.name === 'home' || route.name === 'item') return 'home';
      if (route.name === 'locations') return 'locations';
      if (route.name === 'categories') return 'categories';
      if (route.name === 'settings') return 'settings';
      return '';
    });

    // 添加/编辑是任务式全屏页，隐藏底部导航，让「保存」栏独占底部（否则二者在底部重叠、保存按钮被导航栏挡住点不到）
    const hideTabbar = computed(() => route.name === 'add' || route.name === 'edit');

    // 更新提示（SW 发现新版本）
    const updateReady = ref(false);
    let waitingSW = null;
    window.addEventListener('sw-update-ready', (e) => {
      waitingSW = e.detail;
      updateReady.value = true;
    });
    function applyUpdate() {
      if (waitingSW) {
        window.__updateRequested = true; // 只有用户主动更新才允许 controllerchange 触发刷新
        waitingSW.postMessage({ type: 'SKIP_WAITING' });
      }
      updateReady.value = false;
    }

    // 微信内置浏览器遮罩
    const showWechatMask = ref(env.isWechat);

    return {
      store, route, currentView, viewKey, activeTab, hideTabbar,
      toasts, confirmState, resolveConfirm, busyState,
      updateReady, applyUpdate, showWechatMask, env,
      go: push,
      dismissWechat: () => { showWechatMask.value = false; },
    };
  },
  template: `
    <div class="app">
      <!-- 致命错误（无痕模式等） -->
      <div v-if="store.fatalError" class="fatal">
        <div class="fatal-emoji">😕</div>
        <div class="fatal-msg">{{ store.fatalError }}</div>
      </div>

      <template v-else-if="store.ready">
        <main class="app-main" :class="{ 'app-main-full': hideTabbar }">
          <component :is="currentView" :key="viewKey" />
        </main>

        <nav class="tabbar" v-show="!hideTabbar">
          <button class="tab" :class="{ 'tab-on': activeTab === 'home' }" @click="go('/')">
            <span class="tab-icon">🏠</span><span class="tab-label">物品</span>
          </button>
          <button class="tab" :class="{ 'tab-on': activeTab === 'locations' }" @click="go('/locations')">
            <span class="tab-icon">📍</span><span class="tab-label">位置</span>
          </button>
          <button class="tab tab-add" @click="go('/add')">
            <span class="tab-add-btn">＋</span>
          </button>
          <button class="tab" :class="{ 'tab-on': activeTab === 'categories' }" @click="go('/categories')">
            <span class="tab-icon">🏷️</span><span class="tab-label">分类</span>
          </button>
          <button class="tab" :class="{ 'tab-on': activeTab === 'settings' }" @click="go('/settings')">
            <span class="tab-icon">⚙️</span><span class="tab-label">设置</span>
          </button>
        </nav>
      </template>

      <div v-else class="loading">
        <div class="loading-spinner"></div>
        <div>加载中…</div>
      </div>

      <!-- toast -->
      <div class="toast-wrap">
        <div v-for="t in toasts" :key="t.id" class="toast" :class="'toast-' + t.type">{{ t.msg }}</div>
      </div>

      <!-- 确认对话框 -->
      <div v-if="confirmState.show" class="dialog-mask" @click.self="resolveConfirm(false)">
        <div class="dialog">
          <div class="dialog-title">{{ confirmState.title }}</div>
          <div class="dialog-msg">{{ confirmState.message }}</div>
          <div class="dialog-actions">
            <button class="btn-text" @click="resolveConfirm(false)">{{ confirmState.cancelText }}</button>
            <button class="btn-text" :class="confirmState.danger ? 'btn-danger-text' : 'btn-primary-text'"
                    @click="resolveConfirm(true)">{{ confirmState.okText }}</button>
          </div>
        </div>
      </div>

      <!-- 全屏进度 -->
      <div v-if="busyState.show" class="busy-mask">
        <div class="busy-box">
          <div class="loading-spinner"></div>
          <div class="busy-text">{{ busyState.text }}</div>
          <div v-if="busyState.progress >= 0" class="busy-bar">
            <div class="busy-bar-fill" :style="{ width: Math.round(busyState.progress * 100) + '%' }"></div>
          </div>
        </div>
      </div>

      <!-- 更新提示 -->
      <div v-if="updateReady" class="update-toast">
        发现新版本
        <button class="btn-mini btn-primary" @click="applyUpdate">立即更新</button>
      </div>

      <!-- 微信遮罩 -->
      <div v-if="showWechatMask" class="wechat-mask" @click="dismissWechat">
        <div class="wechat-arrow">☝️ 点右上角「···」</div>
        <div class="wechat-text">请选择「在浏览器打开」<br/>才能正常使用、拍照和保存数据</div>
        <button class="btn-text wechat-dismiss">我知道了</button>
      </div>
    </div>
  `,
};

// ---- 启动 ----
const app = createApp(App);
app.component('photo-img', PhotoImg);
app.component('item-card', ItemCard);
app.component('tag-input', TagInput);
app.component('location-picker', LocationPicker);
app.component('category-icon', CategoryIcon);
app.component('voice-input', VoiceInput);
app.component('location-tree', LocationTree);
app.component('location-map', LocationMap);

async function boot() {
  initRouter();
  await initStore();
  app.mount('#app');
  registerSW();
}

// ---- Service Worker 注册与更新流程 ----
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (!window.isSecureContext) return; // 局域网 http 下 SW 不可用，本地 localhost 除外（isSecureContext 会为 true）
  navigator.serviceWorker.register('./sw.js').then(reg => {
    // 已有等待中的新版本
    if (reg.waiting && navigator.serviceWorker.controller) {
      window.dispatchEvent(new CustomEvent('sw-update-ready', { detail: reg.waiting }));
    }
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          window.dispatchEvent(new CustomEvent('sw-update-ready', { detail: nw }));
        }
      });
    });
  }).catch(() => { /* 注册失败不影响使用 */ });

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 首次安装时 SW 接管页面也会触发本事件——那时不该刷新（否则用户第一次打开会莫名闪一下）。
    // 只有用户点了「立即更新」（__updateRequested）才刷新加载新版本。
    if (!window.__updateRequested || reloading) return;
    reloading = true;
    location.reload();
  });
}

boot();
