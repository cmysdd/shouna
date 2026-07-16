// ui.js — toast、确认对话框、格式化助手、首页筛选状态

const { reactive } = Vue;

// 首页筛选状态（分类页/标签云点击后跳回首页时套用；仅存内存，不落库）
export const homeFilters = reactive({
  q: '',
  categoryId: null,
  tag: null,
  hasPhoto: false,
});
export function clearFilters() {
  homeFilters.q = '';
  homeFilters.categoryId = null;
  homeFilters.tag = null;
  homeFilters.hasPhoto = false;
}

// ---- toast ----
export const toasts = reactive([]);
let toastSeq = 0;
export function toast(msg, opts = {}) {
  const id = ++toastSeq;
  const t = { id, msg, type: opts.type || 'info' };
  toasts.push(t);
  setTimeout(() => {
    const i = toasts.findIndex(x => x.id === id);
    if (i >= 0) toasts.splice(i, 1);
  }, opts.duration || 2200);
}

// ---- 确认对话框（promise 化）----
export const confirmState = reactive({
  show: false, title: '', message: '', okText: '确定', cancelText: '取消', danger: false,
  _resolve: null,
});
export function confirmDialog({ title = '确认', message = '', okText = '确定', cancelText = '取消', danger = false } = {}) {
  return new Promise(resolve => {
    confirmState.show = true;
    confirmState.title = title;
    confirmState.message = message;
    confirmState.okText = okText;
    confirmState.cancelText = cancelText;
    confirmState.danger = danger;
    confirmState._resolve = resolve;
  });
}
export function resolveConfirm(val) {
  confirmState.show = false;
  if (confirmState._resolve) { confirmState._resolve(val); confirmState._resolve = null; }
}

// ---- 全屏进度遮罩（导出/恢复备份时用）----
export const busyState = reactive({ show: false, text: '', progress: -1 });
export function showBusy(text, progress = -1) {
  busyState.show = true;
  busyState.text = text;
  busyState.progress = progress;
}
export function hideBusy() { busyState.show = false; }

// ---- 格式化 ----
export function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fmtBytes(n) {
  if (!n && n !== 0) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

// ---- 环境检测 ----
export const env = {
  isIOS: /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), // iPadOS 桌面 UA
  isWechat: /MicroMessenger/i.test(navigator.userAgent),
  isStandalone: window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true,
  isSecure: window.isSecureContext === true,
};
