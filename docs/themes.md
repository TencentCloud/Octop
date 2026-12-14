# Themes

A theme is a **complete frontend**, not a CSS skin. One deployment has one active theme. Every user, the web dashboard, and the desktop app load that same bundle. Admins with the `app_config` permission install, switch, and delete themes.

中文说明：[THEME_DEVELOPMENT.md](THEME_DEVELOPMENT.md).

---

## Switch the active theme

Open **Application Settings → Themes** (`/admin/advanced?tab=themes`).

- **Use** writes `theme` in `~/.octop/config.json` and applies it on the next page load. No process restart.
- **Upload** installs a `.zip`. **Download template** returns the starter in `examples/theme-starter/`.
- The same `theme` field remains on **Application Settings → App config**. Saving a missing or broken id is rejected, so a typo does not replace a working theme.
- `OCTOP_THEME` overrides the file for that process. The Themes page shows the override and disables switching until the variable is unset.

The built-in id is `default` (the dashboard shipped with Octop). It cannot be deleted or overwritten.

## What a broken theme does

Octop does **not** fall back to `default` when the configured theme is missing, has no usable `theme.json` / `index.html`, or declares a higher `min_octop_version`. The configured id stays, and `/` returns a 503 page that names the reason.

Recover by editing `theme` in `~/.octop/config.json` back to `default`, or start with `OCTOP_THEME=default`. There is no public URL that bypasses the configured theme.

## Install layout

Custom themes live under `~/.octop/themes/<id>/` (`OCTOP_HOME` when set). The directory name must equal `theme.json` → `id`.

```text
~/.octop/themes/my-theme/
├── theme.json
├── preview.png          # optional
└── dist/
    └── index.html       # required, path set by entry
```

A ZIP is the same tree, zipped from the theme root (include `theme.json`, not only `dist/`). Limits: 100 MB compressed, 5,000 entries, 250 MB uncompressed. Path traversal and symlinks are rejected. Re-uploading an id replaces that theme. The active theme and `default` cannot be deleted.

### `theme.json`

| Field | Required | Meaning |
|-------|----------|---------|
| `id` | yes | 1–64 characters: letters, digits, `.`, `_`, `-`. Not `default`. Must match the directory name. |
| `name` | yes | Label on the Themes page. |
| `version` | yes | Theme version, for example `1.0.0`. |
| `entry` | yes | Relative directory that contains `index.html`. No `..` and no absolute path. `.` is allowed. |
| `author` | no | Shown on the card. |
| `description` | no | Shown on the card. |
| `min_octop_version` | no | Refuse to load when this Octop build is older. |
| `preview` | no | Image path relative to the theme root (not `entry`): png, jpg, webp, gif, or svg, up to 8 MB. |

```json
{
  "id": "my-theme",
  "name": "My Theme",
  "version": "1.0.0",
  "entry": "dist",
  "author": "Your Name",
  "description": "A custom Octop frontend.",
  "min_octop_version": "0.1.0",
  "preview": "preview.png"
}
```

## Build a theme with Node.js

Any toolchain that emits static files works. Vite is the usual choice: `base: "/"`, `build.outDir: "dist"`, then place `theme.json` and `preview.png` **next to** `dist/`, not inside it.

```ts
// vite.config.ts
export default {
  base: "/",
  build: { outDir: "dist" },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8088",
      "/ws": { target: "ws://127.0.0.1:8088", ws: true },
    },
  },
};
```

Copy the theme root to `~/.octop/themes/<id>/`, or zip that root and upload it on the Themes page.

The Vite dev server (`:5173` by default) serves your source. It does not read `config.json`. The installed theme is what `octop run` serves at `http://127.0.0.1:8088/`.

## Contract with the backend

Keep these prefixes for Octop. Anything else that is not a real file falls back to `entry/index.html`, so client-side routes work.

| Prefix | Owner |
|--------|--------|
| `/api/` | Octop HTTP API |
| `/ws` | Octop WebSocket |
| `/.well-known/` | Octop |

Turn on `"enable_api_docs": true` and open `/api/docs` for the live schema. Calls that need a user send `Authorization: Bearer <token>`. The built-in dashboard stores that token as `auth_token` in `localStorage` or `sessionStorage`. When a response includes `X-Octop-Access-Token`, replace the stored token.

Do not register a site-wide service worker. The built-in dashboard does, and a cached `index.html` hides a theme switch. If the active theme is not `default` and has no `sw.js`, Octop serves a worker that clears Cache Storage and unregisters itself, so other browsers drop the old cache on their next `/sw.js` fetch. A theme that ships its own `sw.js` is served as-is.

`index.html` is sent with `Cache-Control: no-cache`. Fingerprinted files under `assets/` are cached as immutable. Sibling `.br` / `.gz` files are negotiated from `Accept-Encoding`.

## Admin API

All routes require `app_config`.

| Method | Path | Effect |
|--------|------|--------|
| `GET` | `/api/admin/themes` | Installed themes, active id, and any `OCTOP_THEME` override |
| `PUT` | `/api/admin/themes/active` | Body `{ "theme": "<id>" }`. Rejects an unusable id |
| `POST` | `/api/admin/themes/upload` | Multipart ZIP install |
| `DELETE` | `/api/admin/themes/{id}` | Remove a non-active custom theme |
| `GET` | `/api/admin/themes/{id}/preview` | Preview image |
| `GET` | `/api/admin/themes/template` | Starter ZIP |

## Try the starter

```bash
mkdir -p ~/.octop/themes
cp -R examples/theme-starter ~/.octop/themes/theme-starter
```

On **Application Settings → Themes**, choose **Octop Theme Starter** and reload `http://127.0.0.1:8088/`.

## Example: Octop Bot

`examples/theme-octop-bot/` packs the [Octop Bot](https://github.com/alison-xx/octop-bot) web client as a theme: each expert appears as a Bot you can chat with one to one, expert teams appear as group chats, new Bots start from role templates, and models, connectors, skills, knowledge and scheduled tasks share one settings centre. Signing in to a Lynxce account or a cloud Octop Bot instance adds the Bot market, group chats with friends and cloud computers. It shows a theme built from another project's frontend at a pinned commit; see its README for the build steps.
