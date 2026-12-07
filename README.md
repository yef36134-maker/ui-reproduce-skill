# ui-reproduce

按设计稿把页面还原成 HTML/CSS，并把「还原度」变成可测量的数字。

不是"让 AI 画一个像的页面"，而是**禁则 + 拆解 + 模块化还原 + 打分回炉**：先把设计稿拆成 spec，再一个模块一个模块还原，最后由独立评审打分，不到 90 分就按清单继续改。

> 适合：B 端控制台、仪表盘、后台页、落地页、组件还原。
> 不适合：从零做视觉方向（那是另一个 skill 的事）。

---

## 它解决什么

| 你的困扰 | 它的做法 |
|---|---|
| AI 做出来和设计稿差很多 | 所有数值来自 spec，不靠它猜 |
| 不知道差在哪 | 逐元素输出「期望 vs 实际」 |
| 越改越偏 | 只修 Top3，一轮一类 |
| 交付像"截图" | 每个控件可点、状态齐全 |
| 研发复用不了 | 规范组件覆盖率写进评分 |

---

## 安装

把整个目录放到你的 skill 目录下，二选一：

```bash
# 方式一：项目级
cp -r ui-reproduce <your-project>/.agents/skills/

# 方式二：用户级（DSH）
cp -r ui-reproduce ~/.dsh/skills/
```

零依赖：只要求本机有 Chrome / Edge / Chromium，Node.js 22+。

---

## 三段流程

```
0  禁则（必读）     不得自创/改文案/改层级/换标签/转位图/隐瞒缺失
1  拆解            形 · 色 · 字 · 构 · 质 + 素材 → spec.json + spec.md
2  模块化还原      按区块切，一块一块做，每块立刻验收
3  评分回炉        独立评审打分，<90 修 Top3，最多 3 轮
```

### 0 · 禁则

见 [`references/forbidden.md`](references/forbidden.md)。七条，违反任意一条本轮判失败。

### 1 · 拆解

按五类逐项过：

| 类别 | 要拆什么 |
|---|---|
| 形 | 圆角、边框、阴影、图标形状 |
| 色 | 主色、背景、状态色、透明度、渐变 |
| 字 | 字族、字号、字重、行高、字距、颜色 |
| 构 | 层级、位置、尺寸、间距、对齐、顺序 |
| 质 | 渐变、模糊、噪点、图片质感 |
| 素材 | SVG / PNG / WebP / 字体，标格式与是否带动效 |

产出两份：`spec.json`（机器）+ `spec.md`（表格，给人确认）。**确认后才动手。**

### 2 · 模块化还原

模块内顺序固定：结构 → 样式 → 交互。
每完成一个模块立刻验收，通过再下一个；全部完成后拼整页，再跑一次全页。

### 3 · 评分

```bash
node scripts/verify.mjs spec.json page.html --out out/
```

输出：

- `out/score.json` — 总分、七项分、Top3、一票否决
- `out/diff.json` — 逐条差异
- `out/page.jpg` — 证据截图

终端直接给结论：

```
还原度 81 / 100（目标 90） ✗
structure 70 · layout 96 · type 94 · assets 70 · interaction 65
一票否决：元素缺失 / 动效素材被转位图 / 死按钮
优先修：structure / interaction / assets
```

---

## 评分模型

| 分项 | 权重 | 扣分 |
|---|---|---|
| 结构完整 | 20% | 缺失/多余 −5；层级错 −5；顺序错 −3 |
| 布局几何 | 25% | 偏差 >1px 每处 −2（上限 −40） |
| 排版 | 15% | 字号/字重/行高/颜色 每处 −3 |
| 素材与格式 | 10% | SVG 转位图 −15；引用错 −5 |
| 交互 | 15% | 死按钮 −10；状态缺失 −5 |
| 规范复用 | 10% | 100 − 合规率×100 |
| 像素相似度 | 5% | 100 − 差异率×20 |

**一票否决**：元素缺失 / 动效素材转位图 / 死按钮 / 规范覆盖率 <60%。

**三档阈值**：90 可交付 · 95 可对外 · 98 交研发。

---

## 试跑

```bash
cd ui-reproduce-skill
node scripts/verify.mjs examples/spec.json examples/good.html --out /tmp/good   # 100 分
node scripts/verify.mjs examples/spec.json examples/bad.html  --out /tmp/bad    # 81 分，报错 15 项
```

---

## 目录

```
ui-reproduce/
├── SKILL.md
├── references/
│   ├── forbidden.md      七条禁则
│   ├── spec-schema.md    spec 字段与五类拆解
│   ├── rules.md          R01–R20
│   └── scoring.md        评分机制
├── scripts/
│   ├── verify.mjs        量测 + 打分
│   └── lib/cdp.mjs       浏览器驱动辅助
└── examples/
```

---

## 说明

- `scripts/lib/cdp.mjs` 是本地浏览器驱动辅助（零依赖 CDP 封装）。如果要在公开仓库发布，请确认它的来源与许可证。
- 评分里的 `system`（规范组件覆盖率）与 `pixel`（像素相似度）默认留空、不参与加权：前者需要你的组件库清单，后者需要同视口设计稿截图。
