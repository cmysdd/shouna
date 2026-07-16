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
const VERB_MOVE = ['移到', '移动到', '移进', '挪到', '挪进', '移', '挪'];  // 把A移到B下面
const UNDER = ['下面', '里面', '底下', '下', '里', '中'];       // "在A下面/里"
const NUM_WORDS = ['一个', '一', '个', '只', '把', '条', '张', '瓶', '盒', '包', '袋', '副', '双', '件'];
const SPLIT_RE = /[，,。.；;\n]|然后|接着|还有|再把|再放|再建|再新建|另外/;
// 类别短语引导词：类别是电子数码 / 分类为工具 / 归类到药品 / 属于衣物
const CAT_LEAD = ['类别是', '类别为', '类别', '分类是', '分类为', '分类', '归类到', '归类为', '归类', '归到', '归为', '属于', '算', '是'];

// 从一段文字里抽出末尾的"类别短语"，返回 { rest, category }
// 例："电视 类别是电子数码" → { rest:'电视', category:'电子数码' }；无则 category=null
function extractCategory(seg) {
  let s = (seg || '').trim();
  // 找最靠后的一个引导词，且其后是分类名（避免把"是"误伤，只在明确引导词时切）
  for (const lead of ['类别是', '类别为', '类别', '分类是', '分类为', '分类', '归类到', '归类为', '归类', '归到', '归为', '属于']) {
    const i = s.lastIndexOf(lead);
    if (i >= 0) {
      const cat = s.slice(i + lead.length).trim().replace(/[的了吧呢啊]$/,'').trim();
      const rest = s.slice(0, i).trim();
      if (cat) return { rest, category: cat };
    }
  }
  return { rest: s, category: null };
}

// 判断整段是不是"纯类别声明"（作为独立子句出现，如"…，类别是电子数码"）
function asCategoryOnly(seg) {
  const s = (seg || '').trim();
  for (const lead of ['类别是', '类别为', '类别', '分类是', '分类为', '分类', '归类到', '归类为', '归类', '归到', '归为', '属于']) {
    if (s.startsWith(lead)) {
      const cat = s.slice(lead.length).trim().replace(/[的了吧呢啊]$/,'').trim();
      if (cat) return cat;
    }
  }
  return null;
}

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

// —— 从物品名开头抽取数量 ——
// "三个黄衣服"→{qty:3,name:'黄衣服'}；"2瓶酱油"→{qty:2,name:'酱油'}；"黄衣服"→{qty:null,name:'黄衣服'}
const CN_DIGIT = { 零:0, 〇:0, 一:1, 二:2, 两:2, 俩:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9, 十:10 };
const QUANTIFIERS = ['个', '只', '条', '张', '瓶', '盒', '包', '袋', '副', '双', '件', '把', '支', '本', '罐', '桶', '块', '台', '部', '根', '串', '套', '份'];
function parseCnNumber(str) {
  // 支持："十"=10、"十五"=15、"二十"=20、"二十三"=23、纯个位
  str = str.trim();
  if (/^\d+$/.test(str)) return parseInt(str, 10);
  if (str === '十') return 10;
  let m = str.match(/^(.?)十(.?)$/);
  if (m) {
    const tens = m[1] ? (CN_DIGIT[m[1]] ?? null) : 1;
    const ones = m[2] ? (CN_DIGIT[m[2]] ?? null) : 0;
    if (tens === null || ones === null) return null;
    return tens * 10 + ones;
  }
  if (str.length === 1 && str in CN_DIGIT) return CN_DIGIT[str];
  return null;
}
function extractQuantity(name) {
  const s = (name || '').trim();
  if (!s) return { qty: null, name: s };
  // 匹配开头的 数字/中文数 + 可选量词
  const m = s.match(/^([0-9]+|[零〇一二两俩三四五六七八九十]+)([个只条张瓶盒包袋副双件把支本罐桶块台部根串套份])?(.+)$/);
  if (!m) return { qty: null, name: s };
  const num = parseCnNumber(m[1]);
  if (num === null || num <= 0) return { qty: null, name: s };
  const hasQuantifier = !!m[2];
  const rest = m[3].trim();
  // 没量词时要谨慎：只有"数字+量词+名"才算数量，避免把"三星充电器"的"三"当数量
  // 但用户口语常省量词（"三黄衣服"少见，"三个黄衣服"常见）——所以无量词时不当数量，除非是阿拉伯数字后接明显物品
  if (!hasQuantifier) {
    if (/^[0-9]+$/.test(m[1]) && rest) return { qty: num, name: rest }; // "3黄衣服"
    return { qty: null, name: s }; // 中文数字无量词，保守不拆（"三星"不误伤）
  }
  if (!rest) return { qty: null, name: s }; // "三个"后面没东西，不拆
  return { qty: num, name: rest };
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

  // —— 移动位置层级：把A移到B下面 ——（含"移动/挪"，且带明确的移动动词，优先识别）
  const moveIdx = firstIndexOf(s, VERB_MOVE);
  if (moveIdx >= 0 && hasThingBefore(s, moveIdx)) {
    const m = parseMove(s, moveIdx);
    if (m) return [m];
  }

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

// —— 移动位置：把A移到B下面 / 把厕所移到卫生间下面 / 把X移到顶层 ——
function parseMove(s, moveIdx) {
  const verb = matchedWordAt(s, moveIdx, VERB_MOVE);
  let from = s.slice(0, moveIdx).trim();
  from = stripLead(from, ['把', '将']);
  from = stripTrail(from, ['呢']);
  let to = s.slice(moveIdx + verb.length).trim();
  to = stripLead(to, ['到', '进', '在']);
  to = stripTrail(to, ['下面', '里面', '底下', '下', '里', '中', '这里', '吧', '哦', '啊', '呗', '了']);
  if (!from) return null;
  // "移到顶层/最外面/根目录" → 提升为顶层房间
  const toTop = /^(顶层|最外面|最外层|根目录|外面|一级|第一层)$/.test(to);
  const fromNames = splitPathNames(from);
  const toNames = toTop ? [] : splitPathNames(to);
  return {
    type: 'move_location',
    from: fromNames,       // 要移动的位置（按名字路径定位）
    to: toNames,           // 新的上级（空数组=移到顶层）
    display: (fromNames.join(' › ') || '?') + ' ⇒ ' + (toNames.length ? toNames.join(' › ') + ' 下' : '顶层'),
  };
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

// 存放物品的可读展示（统一含数量/类别）
function putDisplay(op) {
  return (op.name || '（未命名物品）') + (op.qty ? ' ×' + op.qty : '') + ' → '
    + ((op.path || []).join(' › ') || '（未指定位置）')
    + (op.category ? '（' + op.category + '）' : '');
}

// —— 存放物品 ——（支持并列："把黄衣服和蓝裤子放在主卧衣柜" → 两件、同一位置）
function parsePut(s, putIdx) {
  const verb = matchedWordAt(s, putIdx, VERB_PUT);
  let thing = s.slice(0, putIdx).trim();
  thing = stripLead(thing, ['在', '把', '将']);
  thing = stripTrail(thing, ['呢']);

  let where = s.slice(putIdx + verb.length).trim();
  where = stripLead(where, ['在', '到', '进', '了']);
  // 位置里可能跟着类别短语（无逗号连读："放客厅类别是电子数码"）
  const catFromWhere = extractCategory(where);
  where = catFromWhere.rest;
  where = stripTrail(where, ['里面', '里', '中', '内', '吧', '哦', '啊', '呗', '了', '中的']);
  const path = splitPathNames(where);
  const category = catFromWhere.category || null;

  const names = thing.split(CONJ_ITEM_RE).map(t => t.trim()).filter(Boolean);
  if (!names.length) names.push('');   // 没说物品名：保留一条空名操作，交给界面提示补
  return names.map(raw => {
    const { qty, name } = extractQuantity(raw);
    const op = { type: 'put_item', name, qty, path, category };
    op.display = putDisplay(op);
    return op;
  });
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
    // 独立的"类别是X"子句 → 附加到前面最近的存放物品操作上（可覆盖并列的多件）
    const catOnly = asCategoryOnly(c);
    if (catOnly && ops.length) {
      // 把紧邻的、还没指定类别的 put_item 都标上（处理"把A和B放客厅，类别是电子数码"）
      for (let i = ops.length - 1; i >= 0; i--) {
        if (ops[i].type !== 'put_item') break;
        if (!ops[i].category) {
          ops[i].category = catOnly;
          ops[i].display = putDisplay(ops[i]);
        }
      }
      continue;
    }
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
          // 续接存放：同一位置再放一件（"把伞放在玄关，还有雨衣"），同样支持数量
          const { qty, name } = extractQuantity(cont);
          const op = { type: 'put_item', name, qty, path: prev.path, category: null };
          op.display = putDisplay(op);
          ops.push(op);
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
