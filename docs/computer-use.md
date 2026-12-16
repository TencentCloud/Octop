# 电脑操控（Computer use）

让专家查看并操作运行 Octop 的这台电脑上的桌面应用：读取界面结构、截图、点击、输入、滚动和拖拽。

## 开启

1. 打开「个性化 → 工具 → 内置工具」，选中要用的专家。
2. 打开顶部「电脑操控」卡片的开关。Octop 会为该专家启用 `open-computer-use` 技能，并挂上「Octop 电脑操控」连接器（第一次开启时自动创建）。
3. 卡片会显示运行时是否就绪；在 macOS 上还会显示两项系统权限。

需要 `desktop` 权限（与远程桌面相同，默认只有管理员有）。电脑操控会控制运行 Octop 的那台机器，请只在你自己的电脑上开启。

## 运行时

- Octop 桌面客户端（macOS / Windows）已内置运行时，无需安装。
- 其他部署方式：在运行 Octop 的机器上执行 `npm install -g open-computer-use`，然后在卡片上点「重新检测」。

## macOS 权限

需要「辅助功能」和「屏幕录制」两项权限。权限授予**运行 Octop 的应用**：

- 桌面客户端：系统设置里显示为「Octop」。
- 命令行 `octop run`：授予你使用的终端。

在卡片上点「请求授权」，系统会弹出授权提示并把 Octop 加入设置列表；也可以点每一项旁的「打开系统设置」直接跳转。授权后回到卡片点「重新检测」。屏幕录制权限通常要重启 Octop 才生效。

Windows 和 Linux 不需要额外授权，但 Octop 必须运行在已登录的桌面会话中（不能是服务或无桌面的服务器）。

## 第三方组件

运行时组件以 MIT 许可证分发，许可证文本随附在 `src/octop/infra/agents/builtin_skills/open-computer-use/LICENSE` 和桌面客户端的 `tools/open-computer-use.LICENSE` 中。
