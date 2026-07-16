// settings.js — 设置：备份/恢复、存储用量、安装教程、版本、清空数据

import { store, setMeta } from '../store.js';
import { exportBackup, readBackup, restoreBackup, mergeBackup } from '../backup.js';
import { toast, confirmDialog, fmtBytes, fmtDate, env } from '../ui.js';
import { APP_VERSION, CHANGELOG } from '../version.js';
import * as db from '../db.js';

const { ref, reactive, computed, onMounted } = Vue;

export default {
  name: 'SettingsView',
  setup() {
    const restoreInput = ref(null);
    const estimate = reactive({ usage: 0, quota: 0, loaded: false });
    const swVersion = ref('—');
    const pendingRestore = ref(null); // 解析后的备份，等确认
    const showInstall = ref(false);
    const showChangelog = ref(false);

    const counts = computed(() => ({
      items: store.items.length,
      locations: store.locations.length,
      categories: store.categories.length,
      photoBytes: store.meta.photoBytes || 0,
    }));
    const lastBackup = computed(() => store.meta.lastBackupAt ? fmtDate(store.meta.lastBackupAt) : '从未备份');
    const persistGranted = computed(() => store.meta.persistGranted === true);

    onMounted(async () => {
      if (navigator.storage && navigator.storage.estimate) {
        try {
          const est = await navigator.storage.estimate();
          estimate.usage = est.usage || 0;
          estimate.quota = est.quota || 0;
          estimate.loaded = true;
        } catch (e) { /* 忽略 */ }
      }
      // 向 SW 查询版本号
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        try {
          const mc = new MessageChannel();
          mc.port1.onmessage = (ev) => { if (ev.data && ev.data.version) swVersion.value = ev.data.version; };
          navigator.serviceWorker.controller.postMessage({ type: 'GET_VERSION' }, [mc.port2]);
        } catch (e) { /* 忽略 */ }
      }
    });

    async function doExport() {
      try {
        const r = await exportBackup();
        toast(`已导出 ${r.count} 件物品、${r.photos} 张照片`);
      } catch (e) {
        toast(e.message || '导出失败', { type: 'error', duration: 3000 });
      }
    }

    async function onRestoreFile(e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        pendingRestore.value = await readBackup(file);
      } catch (err) {
        toast(err.message || '无法读取备份文件', { type: 'error', duration: 3000 });
      }
    }

    async function doMerge() {
      const parsed = pendingRestore.value;
      if (!parsed) return;
      const ok = await confirmDialog({
        title: '合并导入',
        message: `把备份里的内容并入当前数据：新的加进来、相同的保留较新的一份，你现有的东西不会被删除。确定合并？`,
        okText: '开始合并',
      });
      if (!ok) return;
      try {
        const r = await mergeBackup(parsed);
        pendingRestore.value = null;
        const parts = [];
        if (r.itemsAdded) parts.push(`新增 ${r.itemsAdded} 件`);
        if (r.itemsUpdated) parts.push(`更新 ${r.itemsUpdated} 件`);
        if (r.itemsKept) parts.push(`保留 ${r.itemsKept} 件`);
        toast('合并完成：' + (parts.join('，') || '无变化'), { duration: 3000 });
      } catch (e) {
        toast(e.message || '合并失败', { type: 'error', duration: 3000 });
      }
    }

    async function doOverwrite() {
      const parsed = pendingRestore.value;
      if (!parsed) return;
      const ok = await confirmDialog({
        title: '覆盖恢复',
        message: `将清空当前全部数据，替换为备份中的 ${parsed.summary.items} 件物品、${parsed.summary.photos} 张照片。此操作不可撤销，确定继续？`,
        okText: '清空并恢复', danger: true,
      });
      if (!ok) return;
      try {
        await restoreBackup(parsed);
        pendingRestore.value = null;
        toast('恢复完成');
      } catch (e) {
        toast(e.message || '恢复失败', { type: 'error', duration: 3000 });
      }
    }

    async function wipeAll() {
      const ok1 = await confirmDialog({
        title: '清空全部数据',
        message: '这会删除所有物品、位置、分类和照片，且无法恢复。强烈建议先导出备份。确定继续？',
        okText: '我已备份，继续', danger: true,
      });
      if (!ok1) return;
      const ok2 = await confirmDialog({
        title: '再次确认',
        message: '真的要清空全部数据吗？',
        okText: '清空', danger: true,
      });
      if (!ok2) return;
      try {
        await db.clearAll();
        store.items = [];
        store.locations = [];
        store.categories = [];
        store.meta = {};
        // 重新初始化预置分类
        location.reload();
      } catch (e) { toast('清空失败', { type: 'error' }); }
    }

    return {
      restoreInput, estimate, swVersion, pendingRestore, showInstall, showChangelog,
      APP_VERSION, CHANGELOG,
      counts, lastBackup, persistGranted, env,
      fmtBytes, fmtDate,
      doExport, onRestoreFile, doMerge, doOverwrite, wipeAll,
      cancelRestore: () => { pendingRestore.value = null; },
    };
  },
  template: `
    <div class="view view-settings">
      <div class="view-header">
        <span class="header-spacer"></span>
        <div class="view-title">设置</div>
        <span class="header-spacer"></span>
      </div>

      <div class="settings-group">
        <div class="settings-group-title">数据备份</div>
        <div class="settings-note">
          数据只保存在本设备。<b>换手机、清理浏览器或系统回收空间都可能导致数据丢失</b>，请定期导出备份。
        </div>
        <button class="btn-primary btn-block" @click="doExport">⬇️ 导出备份</button>
        <input ref="restoreInput" type="file" accept=".zip,application/zip" hidden @change="onRestoreFile" />
        <button class="btn-outline btn-block" @click="restoreInput.click()">⬆️ 导入备份（合并 / 覆盖）</button>
        <div class="settings-line">上次备份：{{ lastBackup }}</div>
      </div>

      <div class="settings-group">
        <div class="settings-group-title">存储情况</div>
        <div class="settings-line">物品 {{ counts.items }} 件 · 位置 {{ counts.locations }} 个 · 分类 {{ counts.categories }} 个</div>
        <div class="settings-line">照片占用：约 {{ fmtBytes(counts.photoBytes) }}</div>
        <div v-if="estimate.loaded" class="settings-line">
          本站总用量：{{ fmtBytes(estimate.usage) }}<span v-if="estimate.quota"> / 可用约 {{ fmtBytes(estimate.quota) }}</span>
        </div>
        <div class="settings-line">
          持久化存储：{{ persistGranted ? '✅ 已开启（不易被系统清理）' : '未开启（系统空间紧张时可能被清理，请常备份）' }}
        </div>
      </div>

      <div class="settings-group">
        <div class="settings-group-title">添加到主屏幕</div>
        <div class="settings-note">
          把本页添加到手机主屏幕，像 App 一样从桌面图标打开，数据更不容易被清理，也能离线使用。
        </div>
        <button class="btn-outline btn-block" @click="showInstall = !showInstall">{{ showInstall ? '收起说明' : '查看安装方法' }}</button>
        <div v-if="showInstall" class="install-guide">
          <div class="install-block">
            <b>iPhone / iPad（Safari）</b>
            <ol>
              <li>用 <b>Safari</b> 打开本页（不要在微信里打开）</li>
              <li>点底部中间的「分享」按钮 <span class="mono">⬆️</span></li>
              <li>下滑选择「添加到主屏幕」</li>
              <li>以后从桌面图标打开使用</li>
            </ol>
            <div class="install-warn">⚠️ 主屏幕 App 与 Safari 里的数据是分开的。如果你已在 Safari 里录了数据，请先在 Safari 里「导出备份」，再从主屏幕打开、「从备份恢复」。</div>
          </div>
          <div class="install-block">
            <b>安卓（Chrome / 浏览器）</b>
            <ol>
              <li>用系统浏览器打开本页</li>
              <li>点右上角菜单「⋮」</li>
              <li>选择「安装应用」或「添加到主屏幕」</li>
            </ol>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <div class="settings-group-title">关于</div>
        <div class="settings-line">当前版本：{{ APP_VERSION }}<span v-if="swVersion !== '—' && swVersion !== APP_VERSION">（已装：{{ swVersion }}，重开可更新）</span></div>
        <button class="btn-outline btn-block" @click="showChangelog = !showChangelog">
          {{ showChangelog ? '收起版本历史' : '查看版本历史 / 每个版本做了什么' }}
        </button>
        <div v-if="showChangelog" class="changelog">
          <div v-for="v in CHANGELOG" :key="v.version" class="changelog-item">
            <div class="changelog-head">
              <span class="changelog-ver">{{ v.version }}</span>
              <span class="changelog-title">{{ v.title }}</span>
              <span class="changelog-date">{{ v.date }}</span>
            </div>
            <ul class="changelog-list">
              <li v-for="(t, i) in v.items" :key="i">{{ t }}</li>
            </ul>
          </div>
          <div class="changelog-note">想回到某个旧版本？告诉负责维护的人「回滚到 vX」即可。</div>
        </div>
        <div class="settings-line settings-danger-zone">
          <button class="btn-danger-outline btn-block" @click="wipeAll">清空全部数据</button>
        </div>
      </div>

      <!-- 导入方式选择 -->
      <div v-if="pendingRestore" class="sheet-mask" @click.self="cancelRestore">
        <div class="sheet sheet-auto">
          <div class="sheet-header">
            <button class="btn-text" @click="cancelRestore">取消</button>
            <div class="sheet-title">选择导入方式</div>
            <span class="sheet-header-spacer"></span>
          </div>
          <div class="sheet-body">
            <div class="restore-summary">
              <div>这份备份包含：</div>
              <ul>
                <li>物品 {{ pendingRestore.summary.items }} 件</li>
                <li>位置 {{ pendingRestore.summary.locations }} 个</li>
                <li>分类 {{ pendingRestore.summary.categories }} 个</li>
                <li>照片 {{ pendingRestore.summary.photos }} 张</li>
              </ul>
              <div>导出于：{{ pendingRestore.summary.exportedAt }}</div>
            </div>

            <div class="import-option">
              <button class="btn-primary btn-block" @click="doMerge">合并导入（保留我现有的东西）</button>
              <div class="import-hint">把备份里的内容并进来：新的加进来、相同的取较新的一份，你现在已有的<b>不会被删</b>。多人各自记录、想合到一起时用这个。</div>
            </div>

            <div class="import-option">
              <button class="btn-danger-outline btn-block" @click="doOverwrite">覆盖恢复（清空后替换）</button>
              <div class="import-hint">先<b>清空当前全部数据</b>，再换成这份备份的内容。换手机、或想找回某个时间点的完整快照时用。此操作不可撤销。</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
};
