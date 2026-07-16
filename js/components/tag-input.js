// tag-input.js — 标签输入：已选 chips + 输入框 + 已有标签点选

import { allTags } from '../store.js';

const { ref, computed } = Vue;

export default {
  name: 'TagInput',
  props: { modelValue: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const input = ref('');

    const suggestions = computed(() => {
      const q = input.value.trim().toLowerCase();
      return allTags()
        .filter(({ tag }) => !props.modelValue.includes(tag))
        .filter(({ tag }) => !q || tag.toLowerCase().includes(q))
        .slice(0, 8);
    });

    function add(tag) {
      tag = (tag || '').trim().replace(/^#/, '');
      if (!tag) return;
      if (!props.modelValue.includes(tag)) {
        emit('update:modelValue', [...props.modelValue, tag]);
      }
      input.value = '';
    }
    function remove(tag) {
      emit('update:modelValue', props.modelValue.filter(t => t !== tag));
    }
    function onKey(e) {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        add(input.value);
      } else if (e.key === 'Backspace' && !input.value && props.modelValue.length) {
        remove(props.modelValue[props.modelValue.length - 1]);
      }
    }
    return { input, suggestions, add, remove, onKey };
  },
  template: `
    <div class="tag-input">
      <div class="tag-input-box">
        <span v-for="t in modelValue" :key="t" class="chip chip-on" @click="remove(t)">#{{ t }} ×</span>
        <input v-model="input" @keydown="onKey" @blur="add(input)"
               type="text" placeholder="输入标签，回车添加" enterkeyhint="done" />
      </div>
      <div v-if="suggestions.length" class="tag-suggestions">
        <span v-for="s in suggestions" :key="s.tag" class="chip" @click="add(s.tag)">#{{ s.tag }}</span>
      </div>
    </div>
  `,
};
