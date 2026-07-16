// router.js — 手写 hash 路由（GitHub Pages 子路径下 history 路由会 404，hash 路由天然规避）

const { reactive } = Vue;

export const route = reactive({
  name: 'home',
  params: {},
  fullPath: '/',
});

const ROUTES = [
  { match: [],                        name: 'home' },
  { match: ['add'],                   name: 'add' },
  { match: ['item', ':id'],           name: 'item' },
  { match: ['item', ':id', 'edit'],   name: 'edit' },
  { match: ['locations'],             name: 'locations' },
  { match: ['locations', ':id'],      name: 'locations' },
  { match: ['categories'],            name: 'categories' },
  { match: ['settings'],              name: 'settings' },
];

function parse() {
  const raw = (location.hash || '').replace(/^#/, '') || '/';
  const path = decodeURIComponent(raw.split('?')[0]);
  const segs = path.split('/').filter(Boolean);
  for (const r of ROUTES) {
    if (r.match.length !== segs.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < r.match.length; i++) {
      const m = r.match[i];
      if (m.startsWith(':')) params[m.slice(1)] = segs[i];
      else if (m !== segs[i]) { ok = false; break; }
    }
    if (ok) {
      route.name = r.name;
      route.params = params;
      route.fullPath = path;
      return;
    }
  }
  route.name = 'home';
  route.params = {};
  route.fullPath = '/';
}

export function push(path) {
  const target = '#' + path;
  if (location.hash === target || (path === '/' && !location.hash)) { parse(); return; }
  location.hash = target;
}

export function replace(path) {
  const url = location.pathname + location.search + '#' + path;
  history.replaceState(null, '', url);
  parse();
}

export function back(fallback = '/') {
  if (history.length > 1) history.back();
  else replace(fallback);
}

export function initRouter() {
  window.addEventListener('hashchange', parse);
  parse();
}
