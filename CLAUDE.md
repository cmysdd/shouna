# 项目约定（给未来维护者 / AI）

本项目是**零构建纯静态 PWA**，一个家庭物品收纳管理工具。数据全部存在用户设备本地（IndexedDB），无后端、无账号。

## 铁律（改动前必读）

1. **零构建**：没有 npm / webpack / vite / TypeScript。直接就是 `index.html` + `js/*.js` + `css/app.css`。改完文件用 `dev/启动本地预览.bat` 就能看效果，部署就是把文件拷到 GitHub Pages。
2. **禁止引入任何运行时 CDN 或 npm 依赖**。已有的第三方库（Vue、fflate）以本地文件形式放在 `lib/`。若确需新库，必须下载到 `lib/` 一起部署（中国网络环境 + 离线要求）。
3. **所有资源路径必须以 `./` 开头（相对路径），禁止以 `/` 开头**。因为部署在 GitHub Pages 子路径 `username.github.io/shouna/` 下，绝对路径会 404。
4. **每次修改任何静态文件后，必须把 `sw.js` 顶部的 `CACHE_VERSION` 数字 +1**（如 v1 → v2）。否则用户端 Service Worker 不会拉取新版本，改动不生效。
5. **新增任何静态文件（js/css/图标等），必须同步加进 `sw.js` 的 `ASSETS` 预缓存列表**，否则离线时会缺文件。

## 架构要点

- **Vue 3** 用全局构建版 `lib/vue.global.prod.js`（带模板编译器，模板写在 JS 字符串里）。`index.html` 里先用 classic `<script>` 加载 Vue 挂到 `window.Vue`，再用 `<script type="module">` 加载 `js/app.js`；各模块通过 `const { ... } = Vue` 取 API。
- **hash 路由**（`js/router.js`），不用 vue-router。规避 Pages 子路径下 history 路由 404。
- **内存 store**（`js/store.js`）：启动时把 items/locations/categories 全量读进 reactive 数组，搜索/筛选/树路径全在内存算。写入是写穿透：先 `await` IndexedDB 成功、再改内存数组。
- **数据层**（`js/db.js`）：IndexedDB 封装。⚠️ IDB 事务在遇到非 IDB 的 `await` 时会自动提交/关闭——**事务回调内只发起 IDB 请求，压缩/解压等异步操作必须在开事务之前做完**。
- **照片**（`js/photos.js`）：拍照 → canvas 压缩（最长边 1280，JPEG 0.8）→ 生成 320px 缩略图 → 双写 `photos` / `thumbs` store。展示用 `photo-img` 组件，objectURL 走引用计数 + LRU 缓存，每个 createObjectURL 都有对应的 revoke。
- **备份**（`js/backup.js`）：导出 zip（fflate），含 `data.json` + 照片原样 JPEG。导入是「清空并覆盖」。

## 数据模型（IndexedDB 库名 `jiawu-shouna`，版本 1）

6 个 object store：`items` `locations`（树，邻接表 parentId）`categories` `photos` `thumbs` `meta`（键值）。字段见 `js/db.js` 的 `onupgradeneeded`。升级 schema 时在那里追加 `if (oldVersion < N)`，不要 break，并 +1 `DB_VERSION`。

## 本地预览

双击 `dev/启动本地预览.bat`（需要 Python）。或命令行：`python -m http.server 8000`，访问 http://localhost:8000 。不能用 file:// 直接双击 index.html（ES module 和 SW 都要求 http）。

图标由 `dev/make-icons.ps1` 生成（PowerShell + System.Drawing）。
