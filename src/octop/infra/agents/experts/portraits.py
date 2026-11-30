"""Bundled portraits for the original featured expert templates."""

# Templates listed in the built-in library before the expert market replaced
# that tab (22 cards; the blank ``default`` seed was never shown). Matching is
# by id, not by whatever still happens to live under ``library/``.
FEATURED_EXPERT_TEMPLATE_IDS = frozenset(
    {
        "ai-coding-coach",
        "ai-safety-guardian",
        "business-operations",
        "clinical-learning-subscription",
        "cowork-plugin-management",
        "cvm-ai-doctor",
        "cvm-cluster-doctor",
        "design",
        "engineering",
        "general-assistant",
        "karpathy-knowledge-base",
        "meituan-living-assistant",
        "multi-agent-orchestrator",
        "news-trend",
        "office-automation",
        "ops-engineer",
        "parenting-companion",
        "productivity",
        "stock-assistant",
        "superpowers-methodology",
        "tencentcloud-api",
        "wechat-ops",
    }
)


def builtin_expert_avatar_url(expert_id: str) -> str:
    """Public dashboard URL for a bundled expert portrait."""
    return f"/experts/avatars/{expert_id}.svg"


def featured_expert_portrait_url(slug: str) -> str | None:
    if slug in FEATURED_EXPERT_TEMPLATE_IDS:
        return builtin_expert_avatar_url(slug)
    return None
