/**
 * iconForName — map an expert's ``icon_name`` (a free-form string from the
 * manifest, e.g. ``"cpu"``, ``"trending-up"``, ``"baby"``) to a lucide-react
 * icon node. Returns a sensible default (``Layers``) when the key is missing
 * or unknown so cards never render blank.
 *
 * Ported from finnie's SceneTabContent + Personalization page so the octop
 * Experts page presents the same colourful, themed iconography.
 */

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  Globe,
  BookOpen,
  User,
  Rocket,
  Fingerprint,
  FileText,
  Video,
  Palette,
  TrendingUp,
  PenTool,
  CandlestickChart,
  Home,
  Baby,
  MessageSquare,
  Cpu,
  Server,
  Wrench,
  Heart,
  Layers,
  Mail,
  Zap,
  Terminal,
  ListTodo,
  Presentation,
  Activity,
  HardDrive,
  Bell,
  BarChart3,
  Network,
  ShieldCheck,
  RefreshCw,
  Utensils,
  Coffee,
  ShoppingBag,
  Users,
  Cloudy,
  Cloud,
  CloudCog,
  Laptop,
  Monitor,
  Wifi,
  RadioTower,
  Satellite,
  MapPin,
} from "lucide-react";
import { cn } from "@octop/ui";
import { useAuthImageSrc } from "../../../hooks/useAuthImageSrc";
import { needsAuthBlobFetch } from "../../../utils/toolMediaBlocks";

const iconMap: Record<string, (size: number) => ReactNode> = {
  sparkles: (size) => <Sparkles size={size} />,
  globe: (size) => <Globe size={size} />,
  "book-open": (size) => <BookOpen size={size} />,
  user: (size) => <User size={size} />,
  users: (size) => <Users size={size} />,
  rocket: (size) => <Rocket size={size} />,
  fingerprint: (size) => <Fingerprint size={size} />,
  "file-text": (size) => <FileText size={size} />,
  video: (size) => <Video size={size} />,
  palette: (size) => <Palette size={size} />,
  "trending-up": (size) => <TrendingUp size={size} />,
  "pen-tool": (size) => <PenTool size={size} />,
  "candlestick-chart": (size) => <CandlestickChart size={size} />,
  home: (size) => <Home size={size} />,
  baby: (size) => <Baby size={size} />,
  "message-square": (size) => <MessageSquare size={size} />,
  cpu: (size) => <Cpu size={size} />,
  server: (size) => <Server size={size} />,
  wrench: (size) => <Wrench size={size} />,
  heart: (size) => <Heart size={size} />,
  mail: (size) => <Mail size={size} />,
  zap: (size) => <Zap size={size} />,
  terminal: (size) => <Terminal size={size} />,
  "list-todo": (size) => <ListTodo size={size} />,
  presentation: (size) => <Presentation size={size} />,
  activity: (size) => <Activity size={size} />,
  "hard-drive": (size) => <HardDrive size={size} />,
  "bar-chart-3": (size) => <BarChart3 size={size} />,
  network: (size) => <Network size={size} />,
  "shield-check": (size) => <ShieldCheck size={size} />,
  "refresh-cw": (size) => <RefreshCw size={size} />,
  utensils: (size) => <Utensils size={size} />,
  bell: (size) => <Bell size={size} />,
  coffee: (size) => <Coffee size={size} />,
  "shopping-bag": (size) => <ShoppingBag size={size} />,
  cloudy: (size) => <Cloudy size={size} strokeWidth={1.75} />,
  cloud: (size) => <Cloud size={size} strokeWidth={1.75} />,
  "cloud-cog": (size) => <CloudCog size={size} strokeWidth={1.75} />,
  laptop: (size) => <Laptop size={size} strokeWidth={1.75} />,
  monitor: (size) => <Monitor size={size} strokeWidth={1.75} />,
  wifi: (size) => <Wifi size={size} strokeWidth={1.75} />,
  "radio-tower": (size) => <RadioTower size={size} strokeWidth={1.75} />,
  satellite: (size) => <Satellite size={size} strokeWidth={1.75} />,
  "map-pin": (size) => <MapPin size={size} strokeWidth={1.75} />,
};

export const EXPERT_ICON_NAMES = Object.keys(iconMap);

export function iconForName(
  name: string | null | undefined,
  size = 22,
): ReactNode {
  if (!name) return <Layers size={size} />;
  const fn = iconMap[name];
  return fn ? fn(size) : <Layers size={size} />;
}

/** Prefer a remote ``icon_url`` (SkillHub / market) or uploaded avatar over Lucide. */
export function ExpertIcon({
  iconUrl,
  iconName,
  size = 22,
  className,
}: {
  iconUrl?: string | null;
  iconName?: string | null;
  size?: number;
  className?: string;
}): ReactNode {
  const url = resolveExpertAvatarUrl(iconUrl);
  if (url) {
    return (
      <ExpertIconImage
        url={url}
        iconName={iconName}
        size={size}
        className={className}
      />
    );
  }
  return iconForName(iconName, size);
}

/**
 * Encode the agent-id segment in ``/api/agents/{id}/…`` URLs.
 * Bridge shadow ids contain ``:`` and must match chat WS / threads encoding.
 */
export function normalizeAgentScopedApiUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;
  try {
    const abs = trimmed.startsWith("http")
      ? new URL(trimmed)
      : new URL(trimmed, "http://octop.local");
    const match = abs.pathname.match(/^(\/api\/agents\/)([^/]+)(\/.*)?$/);
    if (!match) return trimmed;
    let agentId = match[2];
    try {
      agentId = decodeURIComponent(agentId);
    } catch {
      /* keep raw */
    }
    const path = `${match[1]}${encodeURIComponent(agentId)}${match[3] || ""}`;
    if (trimmed.startsWith("http")) {
      abs.pathname = path;
      return abs.toString();
    }
    return `${path}${abs.search}${abs.hash}`;
  } catch {
    return trimmed;
  }
}

/** Trust the API ``icon_url``; do not invent scene portraits on the client. */
export function resolveExpertAvatarUrl(iconUrl?: string | null): string | null {
  const url = iconUrl?.trim() || "";
  if (!url) return null;
  if (url.startsWith("/api/agents/")) {
    return normalizeAgentScopedApiUrl(url);
  }
  return url;
}

function ExpertIconImage({
  url,
  iconName,
  size,
  className,
}: {
  url: string;
  iconName?: string | null;
  size: number;
  className?: string;
}) {
  const { src, loadState } = useAuthImageSrc(url);
  const [imgFailed, setImgFailed] = useState(false);
  const [shown, setShown] = useState(false);
  const fadeRef = useRef(false);
  const seenUrl = useRef(url);
  useEffect(() => {
    setImgFailed(false);
  }, [url]);
  if (seenUrl.current !== url) {
    seenUrl.current = url;
    fadeRef.current = loadState === "loading";
  } else if (loadState === "loading") {
    fadeRef.current = true;
  }
  const reveal = loadState === "ready" && Boolean(src) && !imgFailed;
  useEffect(() => {
    if (!reveal || !fadeRef.current) {
      setShown(false);
      return;
    }
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [reveal, src]);
  if (loadState === "error" || imgFailed) {
    return iconForName(iconName, size);
  }
  const cover =
    needsAuthBlobFetch(url) ||
    url.startsWith("blob:") ||
    url.includes("/experts/avatars/");
  // When a fill class is provided (e.g. list/card portrait slot), stretch
  // the fade frame to the parent instead of a fixed ``size`` so uploads
  // match Lucide presets in the 44px catalog chrome.
  const fillSlot = Boolean(className);
  const imageClass = cn(
    "absolute inset-0 block size-full rounded-[inherit]",
    fadeRef.current &&
      (shown
        ? "opacity-100 transition-opacity duration-[220ms] ease-[ease]"
        : "opacity-0"),
    className,
  );
  return (
    <span
      data-avatar-frame={reveal ? "" : undefined}
      className={cn(
        "relative block flex-none overflow-hidden rounded-[inherit]",
        reveal &&
          "bg-muted/75 after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/[0.08] after:content-[''] dark:bg-white/[0.12] dark:after:border-white/[0.18]",
      )}
      style={
        fillSlot
          ? { width: "100%", height: "100%" }
          : { width: size, height: size }
      }
      aria-hidden
    >
      {reveal ? null : (
        <span className="absolute inset-0 rounded-[inherit] bg-[color-mix(in_srgb,var(--muted-foreground)_38%,var(--muted))]" />
      )}
      {reveal ? (
        <img
          src={src}
          alt=""
          className={imageClass}
          onError={() => setImgFailed(true)}
          style={{ objectFit: cover ? "cover" : "contain" }}
        />
      ) : null}
    </span>
  );
}

/**
 * Per-file icon + colour metadata, keyed by canonical filenames (SOUL.md,
 * IDENTITY.md, …). Mirrors finnie's ``CARD_META`` so the file list shows
 * the same colour-coded badges users already recognise from the
 * Personalization page.
 *
 * Unknown filenames render a neutral ``FileText`` badge.
 */
export interface FileMeta {
  icon: ReactNode;
  color: string;
  label: string;
}

type Translator = (key: string) => string;

const FILE_META_MAP: Record<
  string,
  { icon: ReactNode; color: string; labelKey: string }
> = {
  "SOUL.md": {
    icon: <Sparkles size={20} />,
    color: "#7c3aed",
    labelKey: "experts.fileLabel.soul",
  },
  "IDENTITY.md": {
    icon: <Fingerprint size={20} />,
    color: "#db2777",
    labelKey: "experts.fileLabel.identity",
  },
  "USER.md": {
    icon: <User size={20} />,
    color: "#2563eb",
    labelKey: "experts.fileLabel.user",
  },
  "AGENTS.md": {
    icon: <BookOpen size={20} />,
    color: "#059669",
    labelKey: "experts.fileLabel.agents",
  },
  "TOOLS.md": {
    icon: <Wrench size={20} />,
    color: "#f59e0b",
    labelKey: "experts.fileLabel.tools",
  },
  "BOOTSTRAP.md": {
    icon: <Rocket size={20} />,
    color: "#d97706",
    labelKey: "experts.fileLabel.bootstrap",
  },
  "HEARTBEAT.md": {
    icon: <Heart size={20} />,
    color: "#ef4444",
    labelKey: "experts.fileLabel.heartbeat",
  },
  "SKILL.md": {
    icon: <Zap size={20} />,
    color: "#8b5cf6",
    labelKey: "experts.fileLabel.skill",
  },
  "MEMORY.md": {
    icon: <Layers size={20} />,
    color: "#0891b2",
    labelKey: "experts.fileLabel.memory",
  },
  "PROACTIVE.md": {
    icon: <Bell size={20} />,
    color: "#f97316",
    labelKey: "experts.fileLabel.proactive",
  },
};

export function metaForFile(
  path: string,
  t: Translator,
  fallbackColor?: string | null,
): FileMeta {
  const hit = FILE_META_MAP[path];
  if (hit) return { icon: hit.icon, color: hit.color, label: t(hit.labelKey) };
  return {
    icon: <FileText size={20} />,
    color: fallbackColor || "#6366f1",
    label: path.replace(/\.md$/i, ""),
  };
}
