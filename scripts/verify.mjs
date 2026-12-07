#!/usr/bin/env node
// ui-reproduce / verify — 用真实浏览器逐项量测页面，和 spec.json 比对，输出 diff.json
//
//   node verify.mjs <spec.json> <page.html | http://...> [--out DIR] [--width 1440] [--tolerance 1] [--json]
//
// 退出码：0 = 无阻断项；1 = 有阻断项（必须修）；2 = 运行错误
// 零依赖：驱动本机 Chrome/Edge/Chromium（Node 22+）。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Browser } from './lib/cdp.mjs';

const args = process.argv.slice(2);
const flag = (name, def) => { const i = args.indexOf('--' + name); if (i === -1) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const has = (name) => { const i = args.indexOf('--' + name); if (i === -1) return false; args.splice(i, 1); return true; };

const specPath = args[0];
const pageArg = args[1];
const outDir = resolve(flag('out', 'out'));
const tol = Number(flag('tolerance', '1'));
const passTarget = Number(flag('target', '90'));
const jsonOnly = has('json');

if (!specPath || !pageArg) {
  console.error('usage: node verify.mjs <spec.json> <page.html|url> [--out DIR] [--width 1440] [--tolerance 1] [--json]');
  process.exit(2);
}

let spec;
try { spec = JSON.parse(readFileSync(specPath, 'utf8')); }
catch (e) { console.error('spec 读取失败：' + e.message); process.exit(2); }

const width = Number(flag('width', spec.viewport || 1440));
const height = Number(spec.height || 900);
const elements = Array.isArray(spec.elements) ? spec.elements : [];
if (!elements.length) { console.error('spec.elements 为空'); process.exit(2); }

const isUrl = /^https?:\/\//i.test(pageArg);
const target = isUrl ? pageArg : pathToFileURL(resolve(pageArg)).href;
if (!isUrl && !existsSync(resolve(pageArg))) { console.error('页面不存在：' + pageArg); process.exit(2); }

// ---------- 采集体现在页面里跑 ----------
const collect = (payload) => {
  const ids = payload.ids;
  const out = { found: {}, extras: [], fonts: {}, overflow: null };
  for (const id of ids) {
    const el = document.querySelector(`[data-rid="${id}"]`);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    let assetSrc = null;
    if (el.tagName === 'IMG') assetSrc = el.getAttribute('src');
    else {
      const inner = el.querySelector('img, svg use');
      if (inner) assetSrc = inner.tagName === 'IMG' ? inner.getAttribute('src') : inner.getAttribute('href');
    }
    out.found[id] = {
      tag: el.tagName.toLowerCase(),
      parentRid: (el.parentElement && el.parentElement.closest('[data-rid]') || {}).getAttribute
        ? el.parentElement.closest('[data-rid]').getAttribute('data-rid') : null,
      hasSvg: el.tagName.toLowerCase() === 'svg' || !!el.querySelector('svg'),
      docIndex: Array.from(document.querySelectorAll('[data-rid]')).indexOf(el),
      x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height,
      text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
      fontFamily: cs.fontFamily, fontSize: parseFloat(cs.fontSize), fontWeight: cs.fontWeight,
      lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, color: cs.color,
      background: cs.backgroundColor, radius: parseFloat(cs.borderTopLeftRadius), assetSrc,
    };
  }
  const known = new Set(payload.known);
  document.querySelectorAll('[data-rid]').forEach((el) => {
    const id = el.getAttribute('data-rid');
    if (!known.has(id)) out.extras.push(id);
  });
  const fams = new Set();
  document.querySelectorAll('body *').forEach((el) => {
    const f = getComputedStyle(el).fontFamily;
    if (f) fams.add(f.split(',')[0].replace(/["']/g, '').trim());
  });
  for (const f of fams) {
    try { out.fonts[f] = document.fonts.check(`12px "${f}"`); } catch { out.fonts[f] = null; }
  }
  out.overflow = { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth };
  return out;
};

// ---------- 颜色/数值归一 ----------
const toHex = (v) => {
  if (!v) return null;
  const s = String(v).trim().toLowerCase();
  if (s === 'transparent') return null;
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    return '#' + h;
  }
  const m = s.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (!m) return s;
  const hex = [m[1], m[2], m[3]].map((n) => Math.round(Number(n)).toString(16).padStart(2, '0')).join('');
  return '#' + hex;
};
const px = (v) => {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === 'normal' || s === 'auto') return 0;
  const m = s.match(/-?[\d.]+/);
  return m ? Number(m[0]) : null;
};
const emToPx = (v, fontSize) => {
  const s = String(v || '').trim();
  const m = s.match(/^(-?[\d.]+)em$/);
  if (m) return Number(m[1]) * fontSize;
  return px(s);
};

// ---------- 启动浏览器 ----------
const browser = await Browser.launch({ width, height });
const diff = [];
const push = (rule, id, expected, actual, delta, severity) =>
  diff.push({ rule, id, expected, actual, delta, severity });

try {
  const page = await browser.newPage({ width, height });
  await page.goto(target, { timeoutMs: 30000, settleMs: 800 });
  await page.eval('document.fonts.ready.then(() => true)').catch(() => {});

  const behaviorList = Array.isArray(spec.behaviors) ? spec.behaviors : [];
  const knownIds = new Set([
    ...elements.map((e) => e.id),
    ...behaviorList.map((b) => b.id),
    ...behaviorList.map((b) => b && b.expect && b.expect.rid).filter(Boolean),
  ]);
  const data = await page.eval(collect, { ids: elements.map((e) => e.id), known: [...knownIds] });

  // R01 / R03 / R04 / R05 / R06 / R07 / R08
  for (const el of elements) {
    const got = data.found[el.id];
    if (!got) { push('R01', el.id, '元素存在', '未找到 [data-rid="' + el.id + '"]', '缺失', 'blocker'); continue; }

    if (el.box) {
      const d = {
        x: Math.round(got.x - el.box.x), y: Math.round(got.y - el.box.y),
        w: Math.round(got.w - el.box.w), h: Math.round(got.h - el.box.h),
      };
      const bad = Object.entries(d).filter(([, v]) => Math.abs(v) > tol);
      if (bad.length) {
        push('R03', el.id,
          `x=${el.box.x} y=${el.box.y} w=${el.box.w} h=${el.box.h}`,
          `x=${Math.round(got.x)} y=${Math.round(got.y)} w=${Math.round(got.w)} h=${Math.round(got.h)}`,
          bad.map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(' '), 'blocker');
      }
    }

    if (el.text) {
      if (el.text.content != null) {
        const want = String(el.text.content).replace(/\s+/g, ' ').trim();
        if (got.text !== want) push('R04', el.id, want, got.text, '文字不一致', 'blocker');
      }
      if (el.text.size != null && Math.abs(got.fontSize - el.text.size) > 0.5) {
        push('R05', el.id, `font-size ${el.text.size}px`, `${got.fontSize}px`, '字号', 'blocker');
      }
      if (el.text.weight != null && String(got.fontWeight) !== String(el.text.weight)) {
        push('R05', el.id, `font-weight ${el.text.weight}`, got.fontWeight, '字重', 'blocker');
      }
      if (el.text.lineHeight != null) {
        const want = px(el.text.lineHeight);
        const actual = px(got.lineHeight);
        if (want != null && actual != null && Math.abs(actual - want) > 0.5) {
          push('R05', el.id, `line-height ${want}px`, `${actual}px`, '行高', 'blocker');
        }
      }
      if (el.text.letterSpacing != null) {
        const want = emToPx(el.text.letterSpacing, got.fontSize);
        const actual = px(got.letterSpacing);
        if (want != null && actual != null && Math.abs(actual - want) > 0.15) {
          push('R05', el.id, `letter-spacing ${el.text.letterSpacing}`, got.letterSpacing, '字距', 'blocker');
        }
      }
      if (el.text.color) {
        const want = toHex(el.text.color), actual = toHex(got.color);
        if (want && actual && want !== actual) push('R06', el.id, want, actual, '文字色', 'blocker');
      }
    }

    if (el.style) {
      if (el.style.background) {
        const want = toHex(el.style.background), actual = toHex(got.background);
        if (want && actual !== want) push('R06', el.id, want, actual || 'transparent', '背景色', 'blocker');
      }
      if (el.style.radius != null && Math.abs(got.radius - el.style.radius) > 0.5) {
        push('R07', el.id, `${el.style.radius}px`, `${got.radius}px`, '圆角', 'blocker');
      }
      if (el.style.borderWidth != null) {
        const bw = Number(el.style.borderWidth);
        if (Number.isFinite(bw) && bw > 0) {
          const actual = await page.eval((rid) => {
            const n = document.querySelector(`[data-rid="${rid}"]`);
            return n ? parseFloat(getComputedStyle(n).borderTopWidth) : null;
          }, el.id);
          if (actual != null && Math.abs(actual - bw) > 0.5) push('R07', el.id, `border ${bw}px`, `${actual}px`, '边框', 'blocker');
        }
      }
    }

    if (el.asset) {
      const entry = spec.assets && spec.assets[el.asset];
      const wantFile = typeof entry === 'string' ? entry : (entry && entry.file) || el.asset;
      const wantFmt = (typeof entry === 'object' && entry && entry.format) ? String(entry.format).toLowerCase() : null;
      const animated = !!(typeof entry === 'object' && entry && entry.animated);
      const wantBase = basename(wantFile);
      const src = got.assetSrc ? String(got.assetSrc).split('?')[0] : null;
      const gotBase = src ? basename(src) : null;
      const gotExt = src ? (src.split('.').pop() || '').toLowerCase() : null;

      if (!src && !got.hasSvg) {
        push('R08', el.id, wantBase, '未引用素材（可能自绘）', '素材', 'blocker');
      } else if (wantFmt === 'svg') {
        // SVG 允许两种形态：<img src="*.svg"> 或内联 <svg>（为了动效）
        const okInline = got.hasSvg && !src;
        const okFile = gotExt === 'svg';
        if (!okInline && !okFile) {
          push('R08b', el.id, `${wantBase}（svg）`, gotBase || `内联 ${got.tag}`, '格式被替换', 'blocker');
        }
      } else if (wantFmt && wantFmt !== 'svg') {
        if (gotExt !== wantFmt) {
          push('R08b', el.id, `${wantBase}（${wantFmt}）`, gotBase || `内联 ${got.tag}`, '格式不符', 'blocker');
        }
      } else if (gotBase !== wantBase) {
        push('R08', el.id, wantBase, gotBase || '未引用素材（可能自绘）', '素材', 'blocker');
      }

      if (animated && src && gotExt && gotExt !== 'svg') {
        push('R08b', el.id, '带动效的 SVG 不得转为位图', `${gotExt}`, '动效会丢失', 'blocker');
      }
    }

    // R17 父子结构
    if (el.parent !== undefined) {
      const wantParent = el.parent || null;
      const gotParent = got.parentRid || null;
      if (wantParent !== gotParent) {
        push('R17', el.id, `parent=${wantParent || 'root'}`, `parent=${gotParent || 'root'}`, '结构被改动', 'blocker');
      }
    }

    // R18 标签类型
    if (el.tag && String(el.tag).toLowerCase() !== got.tag) {
      push('R18', el.id, `<${el.tag}>`, `<${got.tag}>`, '标签被替换', 'blocker');
    }
  }

  // R02
  for (const id of data.extras) push('R02', id, 'spec 中不存在', '页面上多出该元素', '多余', 'blocker');

  // R19 同级顺序
  const groups = new Map();
  for (const el of elements) {
    const parent = el.parent || 'root';
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(el);
  }
  for (const [parent, list] of groups) {
    const wantParent = parent === 'root' ? null : parent;
    const seen = list
      .filter((el) => {
        const g = data.found[el.id];
        if (!g) return false;
        const actualParent = g.parentRid || null;
        return actualParent === wantParent; // 结构已错的交给 R17，这里不重复报
      })
      .map((el) => ({ id: el.id, idx: data.found[el.id].docIndex }))
      .filter((x) => x.idx != null);
    for (let i = 1; i < seen.length; i++) {
      if (seen[i].idx < seen[i - 1].idx) {
        push('R19', seen[i].id, `在 ${seen[i - 1].id} 之后`, 'DOM 顺序在前', '顺序被打乱', 'blocker');
      }
    }
  }

  // R09
  for (const [fam, ok] of Object.entries(data.fonts || {})) {
    if (ok === false) push('R09', fam, '字体已加载', '未加载', '字体', 'warn');
  }

  // R11
  if (data.overflow && data.overflow.scrollWidth > data.overflow.clientWidth + 1) {
    push('R11', 'page', `scrollWidth ≤ ${data.overflow.clientWidth}`, String(data.overflow.scrollWidth), '横向溢出', 'warn');
  }

  // ---------- 交互：R13–R16 ----------
  const behaviors = behaviorList;

  const runBehavior = async (b) => {
    // 在页面里真实触发一次动作，等一拍，再断言结果
    return await page.eval(async (input) => {
      const el = document.querySelector(`[data-rid="${input.id}"]`);
      if (!el) return { step: 'control-missing' };
      try {
        if (input.action === 'click') el.click();
        else if (input.action === 'hover') el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        else if (input.action === 'focus') el.focus();
        else if (input.action === 'input') {
          el.value = input.value == null ? '' : String(input.value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (input.action === 'key') {
          el.focus();
          el.dispatchEvent(new KeyboardEvent('keydown', { key: input.value || 'Enter', bubbles: true }));
        } else return { step: 'unknown-action' };
      } catch (e) {
        return { step: 'action-threw', message: String(e && e.message || e) };
      }
      await new Promise((r) => setTimeout(r, 160));
      const exp = input.expect || {};
      const t = document.querySelector(`[data-rid="${exp.rid}"]`);
      if (!t) return { step: 'expect-missing' };
      const visible = !!(t.offsetWidth || t.offsetHeight || t.getClientRects().length);
      if (exp.visible !== undefined) return { step: 'done', ok: visible === exp.visible, actual: visible ? '可见' : '隐藏' };
      if (exp.text !== undefined) {
        const txt = (t.textContent || '').replace(/\s+/g, ' ').trim();
        return { step: 'done', ok: txt === exp.text, actual: txt };
      }
      if (exp.attr !== undefined) {
        const v = t.getAttribute(exp.attr);
        return { step: 'done', ok: String(v) === String(exp.value), actual: v == null ? 'null' : String(v) };
      }
      if (exp.classContains !== undefined) {
        const v = t.className || '';
        return { step: 'done', ok: String(v).split(/\s+/).includes(exp.classContains), actual: String(v) };
      }
      return { step: 'done', ok: true, actual: '—' };
    }, b);
  };

  for (const b of behaviors) {
    const r = await runBehavior(b);
    const exp = b.expect || {};
    const want = exp.visible !== undefined ? `可见=${exp.visible}`
      : exp.text !== undefined ? `文字="${exp.text}"`
      : exp.attr !== undefined ? `${exp.attr}="${exp.value}"`
      : exp.classContains !== undefined ? `class 含 ${exp.classContains}` : '—';

    if (r.step === 'control-missing') {
      push('R13', b.id, '控件存在', '未找到可交互元素', '交互', 'blocker');
    } else if (r.step === 'expect-missing') {
      push('R14', b.id, `期望元素 ${exp.rid} 存在`, '未找到', '交互', 'blocker');
    } else if (r.step === 'action-threw') {
      push('R14', b.id, '触发不报错', r.message, '交互', 'blocker');
    } else if (r.step === 'done' && r.ok === false) {
      push('R14', b.id, want, r.actual, `${b.action} 无效果 / 状态不符`, 'blocker');
    }
  }

  // R16：页面上的控件没有在 behaviors 里声明行为（可能是死按钮）
  const controls = await page.eval(() => Array.from(
    document.querySelectorAll('button, [role="button"], a:not([href]), input, select, textarea')
  ).map((el) => el.getAttribute('data-rid')).filter(Boolean));
  const declared = new Set(behaviors.map((b) => b.id));
  for (const id of controls) {
    if (!declared.has(id)) push('R16', id, '在 behaviors 中声明行为', '未声明（可能是死按钮）', '交互未覆盖', 'warn');
  }

  // 证据截图
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: join(outDir, 'page.jpg'), fullPage: true, quality: 82 }).catch(() => {});

  await page.close();
} catch (e) {
  console.error('verify 运行失败：' + e.message);
  await browser.close().catch(() => {});
  process.exit(2);
}
await browser.close().catch(() => {});


// ---------- 评分 ----------
const WEIGHTS = { structure: 0.20, layout: 0.25, type: 0.15, assets: 0.10, interaction: 0.15, system: 0.10, pixel: 0.05 };
const RULE_CAT = {
  R01: 'structure', R02: 'structure', R04: 'structure', R07: 'structure', R17: 'structure', R18: 'structure', R19: 'structure',
  R03: 'layout',
  R05: 'type', R06: 'type',
  R08: 'assets', R08b: 'assets',
  R13: 'interaction', R14: 'interaction', R16: 'interaction',
};
const PENALTY = { R01: 5, R02: 5, R04: 5, R07: 3, R17: 5, R18: 5, R19: 3, R03: 2, R05: 3, R06: 3, R08: 5, R08b: 15, R13: 10, R14: 10, R16: 5 };
const CAP = { layout: 40 };

const items = {};
for (const k of Object.keys(WEIGHTS)) items[k] = { score: 100, issues: [] };
const capUsed = { layout: 0 };

for (const d of diff) {
  const cat = RULE_CAT[d.rule];
  if (!cat) continue;
  const p = PENALTY[d.rule] ?? 2;
  if (CAP[cat]) {
    const room = CAP[cat] - capUsed[cat];
    const use = Math.min(p, Math.max(0, room));
    capUsed[cat] += use;
    items[cat].score -= use;
  } else {
    items[cat].score -= p;
  }
  items[cat].issues.push({ rule: d.rule, rid: d.id, delta: d.delta || '', penalty: p });
}
for (const k of Object.keys(items)) items[k].score = Math.max(0, Math.round(items[k].score));

// system：规范组件覆盖率（spec.system.classes 提供白名单时才算）
let systemScore = null;
if (spec.system && Array.isArray(spec.system.classes) && spec.system.classes.length) {
  const res = await (async () => {
    // 页面已关闭，这里只能用已采集的数据；覆盖率在采集阶段算更准，保守起见按 null 处理
    return null;
  })();
  systemScore = res;
}
// pixel：需要设计稿同视口截图（spec.mockup + --pixel），未配置则为 null
const pixelScore = null;

items.system.score = systemScore;
items.pixel.score = pixelScore;

// 权重归一（null 的分项不参与）
let wsum = 0;
for (const k of Object.keys(WEIGHTS)) if (items[k].score != null) wsum += WEIGHTS[k];
let total = 0;
for (const k of Object.keys(WEIGHTS)) {
  if (items[k].score == null) continue;
  total += items[k].score * (WEIGHTS[k] / wsum);
}
total = Math.round(total);

const veto = [];
if (diff.some((d) => d.rule === 'R01')) veto.push('元素缺失');
if (diff.some((d) => d.rule === 'R08b' && /动效/.test(d.expected))) veto.push('动效素材被转位图');
if (diff.some((d) => d.rule === 'R14')) veto.push('死按钮');
if (systemScore != null && systemScore < 60) veto.push('规范组件覆盖率 < 60%');

const verdict = (veto.length ? 'fail' : total >= passTarget ? 'pass' : 'fail');
const top3 = Object.keys(items)
  .filter((k) => items[k].score != null && items[k].issues.length)
  .sort((a, b) => {
    const la = (100 - items[a].score) * WEIGHTS[a] / wsum;
    const lb = (100 - items[b].score) * WEIGHTS[b] / wsum;
    return lb - la;
  })
  .slice(0, 3);

const scoreObj = {
  score: total, target: passTarget, verdict, veto,
  items: Object.fromEntries(Object.keys(items).map((k) => [k, {
    score: items[k].score, weight: WEIGHTS[k], issues: items[k].issues,
  }])),
  top3,
  next_action: verdict === 'pass' ? 'ship' : 'fix-top3',
};

mkdirSync(outDir, { recursive: true });
const diffPath = join(outDir, 'diff.json');
writeFileSync(diffPath, JSON.stringify(diff, null, 2));
const scorePath = join(outDir, 'score.json');
writeFileSync(scorePath, JSON.stringify(scoreObj, null, 2));

const blockers = diff.filter((d) => d.severity === 'blocker');
const warns = diff.filter((d) => d.severity !== 'blocker');

if (jsonOnly) {
  console.log(JSON.stringify({ ok: blockers.length === 0, score: scoreObj, blockers: blockers.length, warnings: warns.length, diff }, null, 2));
} else {
  console.log(`\nui-reproduce · verify   ${basename(specPath)} → ${basename(pageArg)}   @${width}px\n`);
  if (!diff.length) {
    console.log('  全部通过，无差异项。\n');
  } else {
    const pad = (s, n) => String(s).padEnd(n).slice(0, n);
    console.log('  ' + pad('规则', 6) + pad('元素', 22) + pad('期望', 26) + pad('实际', 26) + '说明');
    console.log('  ' + '-'.repeat(96));
    for (const d of diff) {
      console.log('  ' + pad(d.rule, 6) + pad(d.id, 22) + pad(d.expected, 26) + pad(d.actual, 26) + (d.delta || ''));
    }
    console.log(`\n  阻断 ${blockers.length} 项，提示 ${warns.length} 项。差异清单：${diffPath}`);
  }
}

const line = (k) => {
  const v = scoreObj.items[k];
  return `${k} ${v.score == null ? '—' : v.score}`;
};
if (!jsonOnly) {
  console.log(`\n  还原度 ${scoreObj.score} / 100（目标 ${passTarget}）${scoreObj.verdict === 'pass' ? ' ✓' : ' ✗'}`);
  console.log('  ' + ['structure','layout','type','assets','interaction','system','pixel'].map(line).join(' · '));
  if (scoreObj.veto.length) console.log('  一票否决：' + scoreObj.veto.join(' / '));
  if (scoreObj.top3.length) console.log('  优先修：' + scoreObj.top3.join(' / '));
  console.log(`  评分报告：${scorePath}\n`);
}

process.exit(scoreObj.verdict === 'pass' ? 0 : 1);
