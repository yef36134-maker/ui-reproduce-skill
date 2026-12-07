# spec.json 结构

一份 spec 描述**一个页面在固定视口下**的元素清单。所有数值单位是 px，坐标相对页面左上角（含滚动）。

```json
{
  "viewport": 1440,
  "fonts": ["Inter", "Noto Sans SC"],
  "assets": {
    "icon-agent": "assets/icons/agent.svg",
    "hero-illustration": "assets/hero.png"
  },
  "elements": [
    {
      "id": "hero-title",
      "box": { "x": 120, "y": 96, "w": 640, "h": 56 },
      "text": {
        "content": "开始使用 Agent Runtime",
        "size": 40,
        "weight": 600,
        "lineHeight": 56,
        "letterSpacing": "-0.02em",
        "color": "#111318",
        "align": "left"
      }
    },
    {
      "id": "hero-cta",
      "box": { "x": 120, "y": 200, "w": 120, "h": 40 },
      "text": { "content": "查看文档", "size": 14, "weight": 600, "color": "#FFFFFF" },
      "style": { "radius": 8, "background": "#0A8F4D" }
    },
    {
      "id": "hero-icon",
      "box": { "x": 1280, "y": 80, "w": 96, "h": 96 },
      "asset": "icon-agent"
    }
  ]
}
```

## 字段说明

| 字段 | 必填 | 说明 |
|---|---|---|
| `viewport` | 是 | 设计稿宽度，通常是 1440 / 1920 / 390 |
| `fonts` | 否 | 页面用到的字族；用于检查是否加载 |
| `assets` | 否 | 素材 id → 文件路径；元素用 `asset` 字段引用 |
| `elements[].id` | 是 | 唯一 id；HTML 里对应 `data-rid="<id>"` |
| `elements[].box` | 是 | 元素的外接矩形（含 padding/border），页面绝对坐标 |
| `elements[].text` | 否 | 文字元素：内容、字号、字重、行高、字距、颜色 |
| `elements[].style` | 否 | 容器样式：圆角、背景色、边框 |
| `elements[].asset` | 否 | 引用 `assets` 里的素材 id |
| `elements[].tag` | 否 | 期望的标签（`h1` / `button` / `img` / `svg`…），防止被换成 div |
| `elements[].parent` | 否 | 期望的父级 `id`，防止结构被改（默认根级） |
| `elements[].states` | 否 | 该元素需要覆盖的状态，如 `["default","hover","disabled"]` |

## assets 写法：保留格式

```json
"assets": {
  "icon-agent": { "file": "assets/agent.svg", "format": "svg", "animated": true },
  "hero-shot":  { "file": "assets/hero.webp", "format": "webp" }
}
```

| 字段 | 说明 |
|---|---|
| `file` | 文件路径 |
| `format` | `svg` / `png` / `jpg` / `webp`；用于校验有没有被转格式 |
| `animated` | 该素材带 CSS/SMIL 动效，**禁止转成位图** |

规则：

1. **`format: "svg"` 的素材只能以 `<img src="*.svg">` 或内联 `<svg>` 出现**，转成 png/jpg 会被判失败。
2. **`animated: true` 的素材不得转位图**——转了就丢了动效。
3. 位图素材保持原扩展名，不做二次压缩转换。

## 元素粒度：不能合并

- 一个 spec 元素 = 一个 DOM 节点（可以有自己的子节点，但不能再挂另一个 spec 元素的 id）。
- 不允许把「标题 + 副标题」合成一个 `<h1>`，也不允许把「按钮 + 图标」合成一个 div。
- `tag` 和 `parent` 用来把这些约束写死；不写就不检查，写了就必须一致。

## 约定

1. **`box` 是外接矩形**：测量 `getBoundingClientRect()`，不要用内容区尺寸。
2. **坐标是页面绝对坐标**：`rect.top + window.scrollY`。
3. **文字颜色用计算值**：不要写 `currentColor`，写最终 hex。
4. **一个元素一个 id**：容器和文字是不同元素就分两个 id。
5. **素材单独成元素**：图标/插图不塞进文字元素里，单列一条带 `asset`。



## 拆解口径：形 / 色 / 字 / 构 / 质

拆设计稿时按五类逐项过，避免漏项。对应到字段：

| 类别 | 要拆什么 | 落到 spec 字段 |
|---|---|---|
| **形** | 圆角、边框、阴影、图标形状、按钮形态 | `style.radius` / `style.borderWidth` / `style.shadow` |
| **色** | 主色、背景、状态色、透明度、渐变 | `style.background` / `text.color` / `style.opacity` |
| **字** | 字族、字号、字重、行高、字距、颜色 | `text.*` |
| **构** | 层级、位置、尺寸、间距、对齐、顺序 | `box` / `parent` / 数组顺序 |
| **质** | 渐变、模糊、噪点、图片质感 | `style` 或 `asset`（渐变/纹理建议出图） |
| **素材** | SVG / PNG / WebP / 字体文件 | `assets` + `elements[].asset` |

原则：**能用数值表达的就写数值；不能的大方承认，导出素材**。

## 两份产物：spec.json + spec.md

`spec.json` 给机器用；同时输出一份 `spec.md`（同样的数据，表格版），给设计师确认。

spec.md 建议长这样：

```markdown
# 页面还原清单（待确认）

## 视口
1440 × 900

## 元素（共 12 个）
| id | 类型 | 位置/尺寸 | 字号/字重 | 颜色 | 备注 |
|---|---|---|---|---|---|
| hero-title | h1 | 120,96 · 640×56 | 40/600 | #111318 | 字距 -0.02em |
| hero-cta | button | 120,216 · 120×40 | 14/600 | #FFF on #0A8F4D | 圆角 8 |

## 素材
| id | 文件 | 格式 | 动效 |
|---|---|---|---|
| icon-agent | assets/agent.svg | svg | 是 |

## 待确认
1. 主标题字距是 -0.02em 还是 -1px？
2. 卡片阴影的模糊值看不清
```

**确认后才进入还原**——这一步是"对齐"，不是可选项。

## behaviors：交互规格（第二份必填）

静态元素清单只保证"看起来对"，`behaviors` 保证"点得动"。
没有 behaviors 的页面，验收只能通过外观，交互是盲的。

```json
"behaviors": [
  { "id": "copy-btn", "action": "click", "expect": { "rid": "toast", "visible": true } },
  { "id": "copy-btn", "action": "click", "expect": { "rid": "copy-btn", "text": "已复制" } },
  { "id": "tab-browser", "action": "click", "expect": { "rid": "panel-browser", "visible": true } },
  { "id": "email", "action": "input", "value": "a@b.com", "expect": { "rid": "submit", "attr": "disabled", "value": "false" } }
]
```

| 字段 | 说明 |
|---|---|
| `id` | 被操作的控件，对应 `data-rid` |
| `action` | `click` / `hover` / `focus` / `input` / `key` |
| `value` | `input` 时的输入值；`key` 时的按键名（默认 Enter） |
| `expect.rid` | 断言哪个元素 |
| `expect.visible` | 期望可见 / 隐藏 |
| `expect.text` | 期望文字（归一化空白后精确匹配） |
| `expect.attr` + `expect.value` | 期望某属性值，如 `disabled="true"` |
| `expect.classContains` | 期望 class 含某值 |

规则：

1. **页面上每个可交互控件（button / input / select / role=button / 无 href 的 a）都必须有 behaviors 条目**，否则验收会报"未声明"。
2. 只有 `expect.rid` 的元素可以不在 `elements` 里（比如 toast、弹层）——它们属于运行态，不参与布局比对。
3. 交互断言要**结果导向**：断言"点了之后什么变了"，不要断言"点了"。

## 从 Figma 导出

优先用 Figma REST API 或插件导出节点树，字段对应：

| Figma | spec |
|---|---|
| `absoluteBoundingBox` | `box`（x/y/w/h） |
| `style.fontSize` / `fontWeight` / `lineHeightPx` / `letterSpacing` | `text.*` |
| `fills[0].color` | `text.color` / `style.background` |
| `cornerRadius` | `style.radius` |
| 图片/矢量节点 | `assets` + `asset` |

拿不到 API 时，用截图 + 估算，但必须把估算项标 `"source": "estimate"`，并在 S1 让用户确认。
