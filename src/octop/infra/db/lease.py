"""Same-row leases for one Octop instance.

Channels, cron runs, and connector credential rotation share this shape:

* claim with ``UPDATE ... WHERE until IS NULL OR until < now RETURNING *``
* renew with the same token while ``until`` is still in the future
* release only when the token still matches

The database clock is evaluated inside the write. ``LEASE_SECONDS`` is the
crash fence; the holder releases on the way out, and a long owner renews
every ``RENEW_SECONDS``. A lost claim means another instance owns the row.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

# Long enough for a slow agent turn, short enough that a dead owner is replaced
# within about a minute. Renew well before the deadline.
LEASE_SECONDS = 90
RENEW_SECONDS = 30
RECONCILE_SECONDS = 25


def unix_now_sql(dialect: str) -> str:
    """Database clock as integer Unix seconds, evaluated inside the write."""
    if dialect == "postgresql":
        return "CAST(EXTRACT(EPOCH FROM clock_timestamp()) AS BIGINT)"
    if dialect == "sqlite":
        return "CAST(strftime('%s','now') AS INTEGER)"
    msg = f"unsupported database dialect {dialect!r}"
    raise ValueError(msg)


def cell(row: Mapping[str, Any], key: str, default: Any = None) -> Any:
    try:
        return row[key]
    except (KeyError, IndexError):
        return default


def opt_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    return int(value)


def claim_lease_sql(
    dialect: str,
    *,
    table: str,
    id_column: str,
    owner_column: str,
    token_column: str,
    until_column: str,
    predicate: str = "",
) -> str:
    """Claim a free or expired lease. Placeholders: owner, token, seconds, id, predicate."""
    now = unix_now_sql(dialect)
    extra = f" {predicate}" if predicate else ""
    return (
        f"UPDATE {table} SET {owner_column} = ?, {token_column} = ?, "
        f"{until_column} = {now} + ? "
        f"WHERE {id_column} = ?{extra} "
        f"AND ({until_column} IS NULL OR {until_column} < {now}) "
        "RETURNING *"
    )


def renew_lease_sql(
    dialect: str,
    *,
    table: str,
    id_column: str,
    token_column: str,
    until_column: str,
    predicate: str = "",
) -> str:
    """Extend a live lease. Placeholders: seconds, id, token, then predicate."""
    now = unix_now_sql(dialect)
    extra = f" {predicate}" if predicate else ""
    return (
        f"UPDATE {table} SET {until_column} = {now} + ? "
        f"WHERE {id_column} = ? AND {token_column} = ?"
        f"{extra} AND {until_column} >= {now}"
    )


def release_lease_sql(
    *,
    table: str,
    id_column: str,
    owner_column: str,
    token_column: str,
    until_column: str,
) -> str:
    """Clear a lease. Placeholders: id, token."""
    return (
        f"UPDATE {table} SET {owner_column} = NULL, {token_column} = NULL, "
        f"{until_column} = NULL WHERE {id_column} = ? AND {token_column} = ?"
    )
