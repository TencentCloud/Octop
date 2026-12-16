# Octop Theme Starter

最小可运行示例主题，无需构建即可直接测试 Octop 主题机制。

## 快速体验

1. 将本目录复制到 `~/.octop/themes/theme-starter/`：
   ```bash
   mkdir -p ~/.octop/themes
   cp -r examples/themes/theme-starter ~/.octop/themes/theme-starter
   ```
2. 打开 **应用设置 → 主题**（`/admin/advanced?tab=themes`），对 **Octop Theme Starter** 点 **使用**，然后刷新 `http://127.0.0.1:8088/`。Vite 开发端口不会读取这份主题。
3. 若需切回默认主题，修改 `~/.octop/config.json` 将 `"theme"` 改为 `"default"`，或以 `OCTOP_THEME=default` 启动。
