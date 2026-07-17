// location-map.js — 位置思维导图：中心「家」向右发散，气泡节点 + 贝塞尔曲线连接，分支配色
// 非递归：一次性计算整棵可见树的布局（坐标+连线），用 SVG 画线、绝对定位的卡片当节点。
// 点节点：有子级则展开/收起；叶子则进入该位置看物品。管理态：选中节点后底部出现操作条。

import { childrenOf, itemCountInSubtree, getLocation } from '../store.js';

const { computed } = Vue;

// 布局常量
const COL_W = 138;   // 每一级向右的水平间距
const ROW_H = 52;    // 每个叶子占的垂直高度
const NODE_W = 116;  // 节点卡片宽
const NODE_H = 38;   // 节点卡片高
const PAD_X = 16, PAD_Y = 16;

// 分支配色（每个房间一种色，子孙继承）
const BRANCH_COLORS = ['#e8663a', '#3f7cc0', '#c9a227', '#8e5bc9', '#2fa3a3', '#c0507a', '#5b8c2a', '#d2691e'];
const HOME_COLOR = '#3b7d5b';

export default {
  name: 'LocationMap',
  props: {
    expanded: { type: Object, required: true },
    manage: { type: Boolean, default: false },
    selectedId: { type: String, default: null },
  },
  emits: ['tap', 'select', 'peek'],
  setup(props) {
    // 计算整棵可见树的布局
    const layout = computed(() => {
      const nodes = [];
      const links = [];
      let nextY = 0;

      // 递归排布：返回该节点的 y（子级中点）
      function place(loc, depth, color) {
        const kids = props.expanded[loc.id] ? childrenOf(loc.id) : [];
        const hasKids = childrenOf(loc.id).length > 0;
        let y;
        if (!kids.length) {
          y = nextY * ROW_H + PAD_Y;
          nextY += 1;
        } else {
          const childYs = kids.map((k, i) => place(k, depth + 1, color));
          y = (childYs[0] + childYs[childYs.length - 1]) / 2;
        }
        const x = depth * COL_W + PAD_X;
        nodes.push({
          id: loc.id, name: loc.name, depth, x, y, color,
          count: itemCountInSubtree(loc.id), hasKids,
          expanded: !!props.expanded[loc.id],
        });
        // 连到已展开的子级
        for (const k of kids) {
          const child = nodes.find(n => n.id === k.id);
          if (child) links.push({
            x1: x + NODE_W, y1: y + NODE_H / 2,
            x2: child.x, y2: child.y + NODE_H / 2, color,
          });
        }
        return y;
      }

      const rooms = childrenOf(null);
      // 中心「家」节点在最左，子级=各房间
      let homeY;
      if (!rooms.length) {
        homeY = PAD_Y;
      } else {
        const roomYs = rooms.map((r, i) => place(r, 1, BRANCH_COLORS[i % BRANCH_COLORS.length]));
        homeY = (roomYs[0] + roomYs[roomYs.length - 1]) / 2;
      }
      const home = { id: '__home__', name: '家', depth: 0, x: PAD_X, y: homeY, color: HOME_COLOR, count: 0, hasKids: rooms.length > 0, expanded: true, isHome: true };
      nodes.push(home);
      for (const r of rooms) {
        const child = nodes.find(n => n.id === r.id);
        if (child) links.push({
          x1: PAD_X + NODE_W, y1: homeY + NODE_H / 2,
          x2: child.x, y2: child.y + NODE_H / 2, color: child.color,
        });
      }

      const maxDepth = nodes.reduce((m, n) => Math.max(m, n.depth), 0);
      const width = (maxDepth + 1) * COL_W + NODE_W + PAD_X;
      const height = Math.max(nextY * ROW_H, ROW_H) + PAD_Y * 2;
      return { nodes, links, width, height };
    });

    // 贝塞尔曲线路径
    function pathOf(l) {
      const dx = (l.x2 - l.x1) * 0.5;
      return `M ${l.x1} ${l.y1} C ${l.x1 + dx} ${l.y1}, ${l.x2 - dx} ${l.y2}, ${l.x2} ${l.y2}`;
    }

    return { layout, pathOf, NODE_W, NODE_H };
  },
  template: `
    <div class="map-scroll">
      <div class="map-canvas" :style="{ width: layout.width + 'px', height: layout.height + 'px' }">
        <svg class="map-svg" :width="layout.width" :height="layout.height">
          <path v-for="(l, i) in layout.links" :key="i" :d="pathOf(l)"
                :stroke="l.color" fill="none" stroke-width="2.5" stroke-linecap="round" opacity="0.55" />
        </svg>
        <div v-for="n in layout.nodes" :key="n.id"
             class="map-node" :class="{ 'map-node-home': n.isHome, 'map-node-sel': n.id === selectedId }"
             :style="{ left: n.x + 'px', top: n.y + 'px', width: NODE_W + 'px',
                       borderColor: n.color, background: n.isHome ? n.color : '#fff' }"
             @click="$emit(manage ? 'select' : 'tap', n)">
          <span class="map-node-name" :style="{ color: n.isHome ? '#fff' : '#1f2621' }">
            <span v-if="n.isHome">🏠</span><span v-else>📁</span> {{ n.name }}
          </span>
          <span v-if="n.count" class="map-node-count" :style="{ background: n.color }"
                @click.stop="$emit('peek', n)">{{ n.count }}</span>
          <span v-if="n.hasKids && !n.isHome" class="map-node-toggle" :style="{ color: n.color }">
            {{ n.expanded ? '−' : '+' }}
          </span>
        </div>
      </div>
    </div>
  `,
};
