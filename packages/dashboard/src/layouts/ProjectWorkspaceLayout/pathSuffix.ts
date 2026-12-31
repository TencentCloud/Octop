import { uniq } from "es-toolkit";

export function pathBasename(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!cleaned) return "/";
  const idx = cleaned.lastIndexOf("/");
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

function splitSegments(rawPath: string): string[] {
  return rawPath
    .replace(/\\/g, "/")
    .split("/")
    .filter((s) => s.length > 0);
}

/**
 * Given a list of workspace paths, compute the shortest trailing parent suffix
 * (e.g. `work` vs `personal` or `team-a/sub`) needed to disambiguate items
 * that share the same basename. Unique basenames get `""`.
 */
export function computeDistinguishingSuffixes(
  paths: readonly string[],
): Map<string, string> {
  const result = new Map<string, string>();
  const uniquePaths = uniq(paths);

  // Group by case-sensitive basename first.
  const byBase = new Map<string, string[]>();
  for (const p of uniquePaths) {
    const base = pathBasename(p);
    const list = byBase.get(base);
    if (list) list.push(p);
    else byBase.set(base, [p]);
  }

  for (const group of byBase.values()) {
    if (group.length === 1) {
      result.set(group[0], "");
      continue;
    }

    const segsByPath = new Map<string, string[]>();
    let maxParentDepth = 0;
    for (const p of group) {
      const segs = splitSegments(p);
      // Exclude basename itself; take parent segments from nearest to furthest.
      const parents = segs.slice(0, Math.max(0, segs.length - 1)).reverse();
      segsByPath.set(p, parents);
      if (parents.length > maxParentDepth) maxParentDepth = parents.length;
    }

    for (const p of group) {
      const parents = segsByPath.get(p) ?? [];
      let chosen = "";
      for (let depth = 1; depth <= maxParentDepth; depth++) {
        const prefixSlice = parents.slice(0, depth).reverse();
        const candidate = prefixSlice.join("/");
        let collision = false;
        for (const other of group) {
          if (other === p) continue;
          const otherParents = segsByPath.get(other) ?? [];
          const otherCandidate = otherParents
            .slice(0, depth)
            .reverse()
            .join("/");
          if (otherCandidate === candidate) {
            collision = true;
            break;
          }
        }
        chosen = candidate;
        if (!collision) break;
      }
      result.set(p, chosen);
    }
  }

  return result;
}
