"""In-package plugin directory.

Product plugins are installed from the remote market; this directory does not
ship that catalog. It holds only built-in infra plugins (see
``BUILTIN_INFRA_PLUGIN_IDS`` in ``seed.py``), which ``seed_bundled`` copies when
missing and leaves disabled.
"""

from pathlib import Path


def default_bundled_plugins_root() -> Path:
    """Directory containing one subdirectory per catalog plugin."""
    return Path(__file__).resolve().parent
