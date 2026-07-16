// voice-parse.js — 把一句中文语音/文字，解析成"要做的操作"列表（纯函数，无副作用，可单测）
//
// 支持三类意图：
//   1) 新建位置：      "新建一个主卧" / "在主卧下面新建一个衣柜" / "主卧里加个抽屉"
//   2) 存放物品：      "我把黄衣服放在次卧衣柜里" / "螺丝刀放在工具箱" / "把身份证放主卧床头柜"
//   3) 一句话多条：    用 "，。；、然后 还有 再" 等切分，逐条解析
//
// 输出的每个操作是纯数据；真正落库由调用方（voice 组件）确认后执行，解析器不碰 store。

// —— 触发词表 ——
const VERB_PUT = ['放在', '放到', '放进', '收在', '收到', '存在', '存到', '放', '收', '存'];
const VERB_NEW = ['新建', '新增', '添加', '创建', '加一个', '加个', '建一个', '建个', '加', '建'];
const UNDER = ['下面', '里面', '底下', '下', '里', '中'];       // "在A下面/里"
const NUM_WORDS = ['一个', '一', '个', '只', '把', '条', '张', '瓶', '盒', '包', '袋', '副', '双', '件'];
const SPLIT_RE = /[，,。.；;\n]|然后|接着|还有|再把|再放|再建|再新建|另外/;

function stripLead(s, words) {
  s = s.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of words) {
      if (s.startsWith(w)) { s = s.slice(w.length).trim(); changed = true; }
    }
  }
  return s;
}
function stripTrail(s, words) {
  s = s.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of words) {
      if (s.endsWith(w)) { s = s.slice(0, -w.length).trim(); changed = true; }
    }
  }
  return s;
}
// 去掉数量量词前缀，如 "一个衣柜"→"衣柜"、"个抽屉"→"抽屉"
function stripQuantifier(s) {
  return stripLead(s, NUM_WORDS);
}
// 把 "A的B的C" / "A下面的B" 拆成层级 ['A','B','C']
function splitPathNames(s) {
  s = (s || '').trim();
  if (!s) return [];
  // 统一各种"下级"连接符为"的"
  let t = s;
  for (const u of ['下面的', '里面的', '底下的', '下的', '里的', '中的', '下面', '里面', '底下']) {
    t = t.split(u).join('的');
  }
  const explicit = t.split(/的|＞|>|·/).map(x => stripQuantifier(x.trim())).filter(Boolean);
  // 对每一段再尝试按"房间词边界"二次切分，处理"次卧衣柜""主卧床头柜"这种没写连接词的连读
  const out = [];
  for (const seg of explicit) {
    for (const piece of splitRunOnLocation(seg)) out.push(piece);
  }
  return out;
}

// 房间/区域词（通常是层级的"上一层"，出现在词中间时其后应断开）
const ROOM_SUFFIX = ['主卧', '次卧', '卧室', '客厅', '餐厅', '厨房', '卫生间', '洗手间', '浴室',
  '书房', '阳台', '玄关', '储物间', '储藏室', '衣帽间', '车库', '地下室', '楼上', '楼下', '房间'];
// 常见容器词（一段的结尾若是这些，说明它自成一层）
// 把没有连接词的连读串，按"已知房间词"在中间出现的位置切开：
//   "次卧衣柜" → 词首匹配到"次卧"，其后还有"衣柜" → ['次卧','衣柜']
//   "主卧床头柜" → ['主卧','床头柜']；"衣柜"（不以房间词开头）→ ['衣柜'] 原样返回
function splitRunOnLocation(seg) {
  seg = (seg || '').trim();
  if (!seg) return [];
  for (const room of ROOM_SUFFIX) {
    if (seg.startsWith(room) && seg.length > room.length) {
      const rest = seg.slice(room.length);
      return [room, ...splitRunOnLocation(rest)];
    }
  }
  return [seg];
}

// 解析单条子句，返回操作数组（并列说法一条子句可产出多条操作）
function parseClause(clause) {
  let s = clause.trim();
  if (!s) return [];
  s = stripLead(s, ['我', '请', '帮我', '给我', '想', '要', '把', '将']);

  // —— 判断是不是"新建位置" ——
  // 形态A: "在X下面新建Y" / "X里新建Y"
  // 形态B: "新建X" / "新建一个X" / "新建X和Y、Z"
  const newIdx = firstIndexOf(s, VERB_NEW);
  const putIdx = firstIndexOf(s, VERB_PUT);

  // 存放优先级：句子里同时含"放"和"新建"时，以"放"为主意图（"放在没有的位置就自动建"由执行层处理）
  // 但"在A下面新建B"这种没有物品，只有新建 —— 用是否有 VERB_PUT 且其前面有实义名词来区分。
  if (putIdx >= 0 && hasThingBefore(s, putIdx)) {
    return parsePut(s, putIdx);
  }
  if (newIdx >= 0) {
    return parseNew(s, newIdx);
  }
  if (putIdx >= 0) {
    // "放在主卧衣柜" 前面没写物品名 —— 当作只指定位置的存放（物品名留空，交给界面补）
    return parsePut(s, putIdx);
  }
  return [{ type: 'unknown', raw: clause.trim() }];
}

function firstIndexOf(s, words) {
  let best = -1, bestW = null;
  for (const w of words) {
    const i = s.indexOf(w);
    if (i >= 0 && (best < 0 || i < best)) { best = i; bestW = w; }
  }
  return best;
}
function matchedWordAt(s, idx, words) {
  for (const w of words) if (s.startsWith(w, idx)) return w;
  return '';
}
// 动词前面是否有非"在/位置介词"的实义内容（用来判断"放"前面是不是有物品名）
function hasThingBefore(s, idx) {
  const before = stripLead(s.slice(0, idx), ['在', '到', '把', '将']).trim();
  return before.length > 0;
}

// —— 新建位置 ——（支持并列："新建主卧和次卧、厨房" → 多条；"在客厅新建电视柜和茶几" → 父级共用）
const CONJ_NEW_RE = /和|与|跟|以及|还有|、|\s+/;   // 新建目标可按空格切（听写常在停顿处插空格）
const CONJ_ITEM_RE = /和|与|跟|以及|还有|、/;      // 物品名不按空格切，避免误拆名字

function parseNew(s, newIdx) {
  const before = s.slice(0, newIdx).trim();      // 可能是 "在主卧下面"
  const verb = matchedWordAt(s, newIdx, VERB_NEW);
  const after = s.slice(newIdx + verb.length).trim(); // 可能是 "一个衣柜" / "主卧和次卧、厨房"

  // 父级：before 去掉"在""下面/里"
  let parentPart = stripLead(before, ['在']);
  parentPart = stripTrail(parentPart, UNDER);
  const parentNames = splitPathNames(parentPart);

  const targets = after.split(CONJ_NEW_RE)
    .map(t => stripQuantifier(stripTrail(t.trim(), ['吧', '哦', '啊', '呗'])))
    .filter(Boolean);
  if (!targets.length) return [{ type: 'unknown', raw: s }];
  return targets.map(target => {
    const path = [...parentNames, ...splitPathNames(target)];
    return { type: 'new_location', path, display: path.join(' › ') };
  });
}

// —— 存放物品 ——（支持并列："把黄衣服和蓝裤子放在主卧衣柜" → 两件、同一位置）
function parsePut(s, putIdx) {
  const verb = matchedWordAt(s, putIdx, VERB_PUT);
  let thing = s.slice(0, putIdx).trim();
  thing = stripLead(thing, ['在', '把', '将']);
  thing = stripTrail(thing, ['呢']);

  let where = s.slice(putIdx + verb.length).trim();
  where = stripLead(where, ['在', '到', '进', '了']);
  where = stripTrail(where, ['里面', '里', '中', '内', '吧', '哦', '啊', '呗', '了', '中的']);
  const path = splitPathNames(where);

  const names = thing.split(CONJ_ITEM_RE).map(t => t.trim()).filter(Boolean);
  if (!names.length) names.push('');   // 没说物品名：保留一条空名操作，交给界面提示补
  return names.map(name => ({
    type: 'put_item',
    name,
    path,
    display: (name || '（未命名物品）') + ' → ' + (path.join(' › ') || '（未指定位置）'),
  }));
}

// —— 主入口：一句话 → 操作数组 ——
// 「续接」处理：像"新建主卧和次卧还有厨房"会被 SPLIT_RE 在"还有"处切开，
// 后半段"厨房"没有动词——若前一条操作是新建位置/存放物品，就顺着它的意图续接。
export function parseVoiceCommand(text) {
  const raw = (text || '').trim();
  if (!raw) return [];
  const clauses = raw.split(SPLIT_RE).map(c => c.trim()).filter(Boolean);
  const ops = [];
  for (const c of clauses) {
    for (const op of parseClause(c)) {
      if (op.type === 'unknown' && ops.length) {
        const prev = ops[ops.length - 1];
        const cont = stripQuantifier(op.raw);
        if (prev.type === 'new_location' && cont) {
          // 续接新建：沿用上一条的父级（"在主卧新建衣柜，还有床头柜" → 主卧›床头柜）
          const parent = prev.path.slice(0, -1);
          const path = [...parent, ...splitPathNames(cont)];
          ops.push({ type: 'new_location', path, display: path.join(' › ') });
          continue;
        }
        if (prev.type === 'put_item' && cont) {
          // 续接存放：同一位置再放一件（"把伞放在玄关，还有雨衣"）
          ops.push({
            type: 'put_item', name: cont, path: prev.path,
            display: cont + ' → ' + (prev.path.join(' › ') || '（未指定位置）'),
          });
          continue;
        }
      }
      ops.push(op);
    }
  }
  return ops;
}

// 供测试/调试
export const _internal = { splitPathNames, parseClause, stripQuantifier };
