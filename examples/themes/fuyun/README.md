# 浮云

低眩光的米白纸感主题：暖金点缀、衬线标题，浅色与深色两套，柔和不刺眼，长时间使用也不易视疲劳。

![浮云主题预览](preview.webp)

「浮云」不改前端逻辑，只替换设计变量：`theme.css` 把 Octop 内置的 `--fn-*` 令牌整体重映射
（浅色 + 深色各 162 个），再补少量组件修饰——正文无衬线、标题衬线、卡片圆角与暖调阴影、
药丸主按钮。内置的色板（`data-palette`）也会被压到浮云的配色上。

## 构建

先构建一次前端（`make build`），再运行：

```bash
uv run python examples/themes/fuyun/build.py
```

已经有构建产物时可以直接指定目录（例如已安装的 Octop 包）：

```bash
uv run python examples/themes/fuyun/build.py --dashboard /path/to/octop/dashboard
```

产物在 `examples/themes/fuyun/build/`：

```text
build/
├── fuyun/              # 主题根目录，可直接拷到 ~/.octop/themes/fuyun/
└── fuyun-1.0.0.zip     # 在主题页上传
```

## 安装

打开 **应用设置 → 主题**，点 **上传主题** 选择 ZIP，再点 **使用** 并刷新页面。
要切回默认界面，在主题页选用 **Octop Default**。

## 升级 Octop 之后

内置前端的资源带内容哈希，升级后会换名字。重新跑一遍 `build.py`，上传新的 ZIP 即可；
`theme.css` 不需要改。
