// voice-input.js — 语音/文字快速录入：听写取文字 → 解析 → 确认清单 → 批量执行
//
// 语音来源两条路，自动降级：
//   1) 浏览器 Web Speech API（webkitSpeechRecognition）—— iOS Safari 部分支持；国内安卓多不可用
//   2) 文字兜底：用户点输入框，用【手机键盘上的麦克风🎤】说话（系统听写，最稳），或直接打字
// 解析后一律先展示"将要做什么"，用户确认才落库，避免听错/解析错乱建数据。

import { parseVoiceCommand } from '../voice-parse.js';
import {
  store, setMeta, ensureLocationPath, addItem,
  ensureCategoryByName, reparentLocation, findChildByName, getLocation,
} from '../store.js';
import { toast } from '../ui.js';

const { ref, computed, onMounted, onBeforeUnmount, nextTick } = Vue;

function speechSupported() {
  return typeof window !== 'undefined' &&
    (window.SpeechRecognition || window.webkitSpeechRecognition);
}

export default {
  name: 'VoiceInput',
  emits: ['close', 'done'],
  setup(props, { emit }) {
    const text = ref('');
    const listening = ref(false);
    const ops = ref([]);          // 解析出的操作
    const parsed = ref(false);    // 是否已解析（决定显示"确认清单"还是"输入区"）
    const executing = ref(false);
    const taInput = ref(null);
    // 网页语音在国内常不可用；一旦失败就记住（meta.speechBroken），此后不再显示该按钮
    const canSpeak = computed(() => !!speechSupported() && store.meta.speechBroken !== true);
    let recog = null;

    async function focusTextarea() {
      await nextTick();
      if (taInput.value) taInput.value.focus();
    }

    // 网页语音彻底不可用（网络/服务原因）：记住并引导用键盘话筒
    async function markSpeechBroken() {
      await setMeta('speechBroken', true);
      toast('这台设备的网页语音用不了（很常见）。请点输入框，用键盘上的 🎤 说话', { duration: 4000 });
      focusTextarea();
    }

    function startSpeech() {
      if (!canSpeak.value) { focusTextarea(); return; }
      try {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        recog = new SR();
        recog.lang = 'zh-CN';
        recog.interimResults = true;
        recog.continuous = true;
        let finalText = '';
        recog.onresult = (e) => {
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const r = e.results[i];
            if (r.isFinal) finalText += r[0].transcript;
            else interim += r[0].transcript;
          }
          text.value = (finalText + interim).trim();
        };
        recog.onerror = (e) => {
          listening.value = false;
          if (e.error === 'not-allowed') {
            // 权限问题不算设备不支持，不永久隐藏
            toast('麦克风被禁用了。可在浏览器设置里允许，或点输入框用键盘的 🎤', { duration: 3500 });
            focusTextarea();
          } else if (e.error === 'aborted' || e.error === 'no-speech') {
            // 用户主动停止/没说话，不提示
          } else {
            // network / service-not-allowed / language-not-supported 等：这台设备就是用不了
            markSpeechBroken();
          }
        };
        recog.onend = () => { listening.value = false; };
        recog.start();
        listening.value = true;
      } catch (err) {
        listening.value = false;
        markSpeechBroken();
      }
    }
    function stopSpeech() {
      if (recog) { try { recog.stop(); } catch (e) {} }
      listening.value = false;
    }

    function doParse() {
      stopSpeech();
      const t = text.value.trim();
      if (!t) { toast('请先说话或输入一句话'); return; }
      const result = parseVoiceCommand(t);
      // 给每条补上"是否有问题"的标记与可读展示
      ops.value = result.map((o, i) => annotate(o, result, i));
      parsed.value = true;
      if (!ops.value.length) toast('没听懂这句话，换个说法试试，或直接打字', { duration: 3000 });
    }

    // 预演每条操作，算出可读描述 + 是否需要新建的层级（不落库）
    function annotate(op, all, index) {
      if (op.type === 'new_location') {
        return { ...op, ok: op.path.length > 0, label: '新建位置', text: op.path.join(' › ') };
      }
      if (op.type === 'put_item') {
        const okName = !!op.name;
        return {
          ...op, ok: okName,
          label: '存放物品',
          text: (op.name || '（缺物品名）') + (op.qty ? '（' + op.qty + '个）' : '') + '　放在　'
            + (op.path.join(' › ') || '（未指定位置）')
            + (op.category ? '　类别：' + op.category : ''),
        };
      }
      if (op.type === 'move_location') {
        // 预演：起点必须能在现有位置里定位到；终点不存在也没关系（执行时按名建/找）
        const fromNode = resolveByPath(op.from);
        const ok = !!fromNode;
        const toText = op.to.length ? op.to.join(' › ') + ' 下面' : '顶层';
        return {
          ...op, ok, fromNode, label: '移动位置',
          text: ok ? (op.from.join(' › ') + '　移到　' + toText)
                   : ('找不到位置「' + op.from.join(' › ') + '」'),
        };
      }
      return { ...op, ok: false, label: '没听懂', text: op.raw || '' };
    }

    // 按名字路径在现有位置树里定位一个节点（找不到返回 null）
    function resolveByPath(names) {
      let parentId = null, node = null;
      for (const name of names) {
        node = findChildByName(parentId, name);
        if (!node) return null;
        parentId = node.id;
      }
      return node;
    }

    // 允许用户在确认前删掉某条误识别
    function removeOp(i) { ops.value.splice(i, 1); }

    async function confirmExecute() {
      const list = ops.value.filter(o => o.ok);
      if (!list.length) { toast('没有可执行的操作'); return; }
      executing.value = true;
      let newLoc = 0, newItem = 0, moved = 0, autoCreated = [];
      try {
        for (const op of list) {
          if (op.type === 'new_location') {
            const { created } = await ensureLocationPath(op.path);
            newLoc += created.length;
            autoCreated.push(...created);
          } else if (op.type === 'put_item') {
            let locationId = null;
            if (op.path.length) {
              const r = await ensureLocationPath(op.path);
              locationId = r.locationId;
              if (r.created.length) autoCreated.push(...r.created);
            }
            // 说了类别 → 用该类别（没有就新建）；没说 → 交给 addItem 按名字自动归类
            let categoryId = null;
            if (op.category) {
              const r = await ensureCategoryByName(op.category);
              categoryId = r.categoryId;
            }
            await addItem({ name: op.name, locationId, categoryId, quantity: op.qty || 1 });
            newItem++;
          } else if (op.type === 'move_location') {
            const fromNode = op.fromNode || resolveByPath(op.from);
            if (!fromNode) continue;
            // 终点：按名字路径"有则用、无则建"；空=顶层
            let newParentId = null;
            if (op.to.length) {
              const r = await ensureLocationPath(op.to);
              newParentId = r.locationId;
              if (r.created.length) autoCreated.push(...r.created);
            }
            await reparentLocation(fromNode.id, newParentId);
            moved++;
          }
        }
        const bits = [];
        if (newItem) bits.push(`记录 ${newItem} 件物品`);
        if (newLoc) bits.push(`新建 ${newLoc} 个位置`);
        if (moved) bits.push(`移动 ${moved} 个位置`);
        toast('完成：' + (bits.join('，') || '无变化'), { duration: 3000 });
        emit('done');
      } catch (e) {
        toast(e.message || '执行失败', { type: 'error', duration: 3000 });
      } finally {
        executing.value = false;
      }
    }

    function backToEdit() { parsed.value = false; }

    // 打开面板时：没有可用的一键语音就直接聚焦输入框，方便立刻用键盘话筒
    onMounted(() => { if (!canSpeak.value) focusTextarea(); });
    onBeforeUnmount(stopSpeech);

    return {
      text, listening, ops, parsed, executing, taInput, canSpeak,
      startSpeech, stopSpeech, doParse, removeOp, confirmExecute,
      backToEdit,
      emitClose: () => emit('close'),
    };
  },
  template: `
    <div class="sheet-mask" @click.self="emitClose">
      <div class="sheet sheet-auto voice-sheet">
        <div class="sheet-header">
          <button class="btn-text" @click="emitClose">取消</button>
          <div class="sheet-title">说一句话，快速记录</div>
          <span class="sheet-header-spacer"></span>
        </div>

        <div class="sheet-body">
          <!-- 输入阶段 -->
          <template v-if="!parsed">
            <div class="voice-examples">
              可以这样说（也可以打字）：<br>
              「新建主卧和次卧、厨房」<br>
              「把电视放在客厅，类别是电子数码」<br>
              「把黄衣服放在次卧衣柜里」<br>
              「把厕所移到卫生间下面」
            </div>

            <textarea ref="taInput" v-model="text" class="input voice-textarea" rows="3"
                      placeholder="点这里，用键盘上的 🎤 说话，或直接打字" @focus="stopSpeech"></textarea>

            <button v-if="canSpeak" class="voice-mic" :class="{ 'voice-mic-on': listening }"
                    @click="listening ? stopSpeech() : startSpeech()">
              <span class="voice-mic-icon">🎤</span>
              {{ listening ? '正在听…点击停止' : '一键语音（点击开始说）' }}
            </button>
            <div v-else class="voice-hint">
              这台设备没有网页语音，请点上面输入框，用<b>手机键盘上的 🎤</b> 说话最稳。
            </div>

            <button class="btn-primary btn-lg btn-block" @click="doParse">下一步：看看要做什么</button>
          </template>

          <!-- 确认阶段 -->
          <template v-else>
            <div class="voice-review-title">请确认要执行的操作：</div>
            <div v-if="!ops.length" class="voice-empty">没听懂，请返回换个说法。</div>
            <div class="voice-oplist">
              <div v-for="(op, i) in ops" :key="i" class="voice-op" :class="{ 'voice-op-bad': !op.ok }">
                <div class="voice-op-main">
                  <span class="voice-op-tag" :class="op.type">{{ op.label }}</span>
                  <span class="voice-op-text">{{ op.text }}</span>
                </div>
                <button class="voice-op-del" @click="removeOp(i)">×</button>
              </div>
            </div>
            <div class="voice-note">位置不存在的会<b>自动创建</b>。有识别错的可以点 × 删掉，或返回重说。</div>
            <div class="voice-actions">
              <button class="btn-outline btn-block" @click="backToEdit">‹ 返回修改</button>
              <button class="btn-primary btn-block" :disabled="executing" @click="confirmExecute">
                {{ executing ? '执行中…' : '确认执行' }}
              </button>
            </div>
          </template>
        </div>
      </div>
    </div>
  `,
};
