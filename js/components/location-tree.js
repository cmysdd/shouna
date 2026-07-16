// location-tree.js — 位置树形全景图：缩进 + 连接线，可展开/收起，点节点冒泡给父组件操作
// 递归组件：一个节点渲染自己 + （展开时）递归渲染子节点。

import { childrenOf, itemCountInSubtree } from '../store.js';

const { computed } = Vue;

export default {
  name: 'LocationTree',
  props: {
    parentId: { type: String, default: null },
    depth: { type: Number, default: 0 },
    expanded: { type: Object, required: true }, // reactive Set-like：{ [id]: true }
    manage: { type: Boolean, default: false },
    activeId: { type: String, default: null },
  },
  emits: ['toggle', 'tap', 'move', 'rename', 'add', 'remove'],
  setup(props) {
    const nodes = computed(() => childrenOf(props.parentId));
    const hasKids = (id) => childrenOf(id).length > 0;
    return { nodes, hasKids, countIn: itemCountInSubtree };
  },
  template: `
    <div class="tree-level">
      <div v-for="n in nodes" :key="n.id" class="tree-node">
        <div class="tree-row" :class="{ 'tree-row-active': n.id === activeId }"
             :style="{ paddingLeft: (depth * 18 + 6) + 'px' }">
          <button class="tree-toggle" v-if="hasKids(n.id)" @click="$emit('toggle', n.id)">
            {{ expanded[n.id] ? '▾' : '▸' }}
          </button>
          <span v-else class="tree-toggle tree-toggle-leaf">·</span>
          <span class="tree-name" @click="$emit('tap', n)">
            📁 {{ n.name }}
            <span class="tree-count" v-if="countIn(n.id)">{{ countIn(n.id) }}</span>
          </span>
          <span v-if="manage" class="tree-tools">
            <button class="btn-mini" @click.stop="$emit('add', n)">＋子</button>
            <button class="btn-mini" @click.stop="$emit('move', n)">移动</button>
            <button class="btn-mini" @click.stop="$emit('rename', n)">改名</button>
            <button class="btn-mini btn-danger-mini" @click.stop="$emit('remove', n)">删</button>
          </span>
        </div>
        <location-tree v-if="hasKids(n.id) && expanded[n.id]"
          :parent-id="n.id" :depth="depth + 1" :expanded="expanded"
          :manage="manage" :active-id="activeId"
          @toggle="$emit('toggle', $event)" @tap="$emit('tap', $event)"
          @move="$emit('move', $event)" @rename="$emit('rename', $event)"
          @add="$emit('add', $event)" @remove="$emit('remove', $event)" />
      </div>
    </div>
  `,
};
