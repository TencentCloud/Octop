"""CLI command registry for lazy loading."""

from __future__ import annotations

# command name -> (module path, attribute name, short help)
# Paths under octop.cli are relative; another package uses an absolute module path.
COMMANDS: dict[str, tuple[str, str, str]] = {
    "memory": (".commands.memory", "memory", "Live memory maintenance (backup and slim)."),
    "init": (".commands.init", "init", "Bootstrap an Octop server install."),
    "run": (".commands.run", "run", "Run octop-server in the foreground."),
    "service": (
        ".commands.service",
        "service",
        "System service lifecycle (start/stop/restart/status).",
    ),
    "config": (".commands.config", "config_group", "CLI defaults (pinned user/agent)."),
    "cls": (".commands.cls", "cls_group", "Configure and test Tencent Cloud CLS tracing."),
    "user": (".commands.user", "user", "User management commands (admin only)."),
    "agent": (".commands.agent", "agent", "Agent lifecycle commands."),
    "chats": (".commands.chats", "chats", "Chat REPL and session management."),
    "channel": (".commands.channel", "channel", "Channel management commands."),
    "cron": (".commands.cron", "cron", "Cron job management commands."),
    "provider": (".commands.provider", "provider", "Provider management (admin write)."),
    "models": (".commands.models", "models", "Provider presets and resolved models."),
    "skills": (".commands.skills", "skills", "Per-agent skill enable/disable."),
    "admin": (".commands.admin", "admin", "Admin commands."),
    "captcha": (
        ".commands.captcha",
        "captcha",
        "Login captcha maintenance (lockout escape hatch).",
    ),
    "version": (".commands.version", "version", "Show the installed octop version."),
    "completion": (".commands.completion", "completion", "Shell completion utilities."),
    "update": (".commands.update", "update", "Check for and install a newer Octop release."),
    "clean": (".commands.clean", "clean", "Remove CLI state or wipe all of ~/.octop."),
    "backup": (".commands.backup", "backup", "Export and restore Octop backups."),
    "doctor": (".commands.doctor", "doctor", "Local health checks."),
    "bridge": (".commands.bridge", "bridge", "Manage remote Octop bridge peers."),
    "acp": (".commands.acp", "acp_cmd", "Run Octop agent as ACP server (stdio)."),
    "code": ("octop.code.command", "code_cmd", "Coding agent in the current directory."),
    "plugin": (".commands.plugin", "plugin", "Install and manage plugins."),
    "cloud": (".commands.cloud", "cloud", "Tencent Cloud credential bridge (tccli import)."),
    "migrate": (
        ".commands.migrate",
        "migrate",
        "Migrate SQLite to PostgreSQL or import an OpenClaw or Hermes Agent setup.",
    ),
}
