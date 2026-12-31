import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { __unstable__loadDesignSystem } from "tailwindcss";

const stylesheetPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../ui/src/styles/globals.css",
);

const rootVars = new Map();
const projectStyles = [];

async function loadStylesheet(id, base) {
  const require = createRequire(resolve(base, "package.json"));
  const path =
    id.startsWith(".") || id.startsWith("/")
      ? resolve(base, id)
      : require.resolve(id, { paths: [base] });
  const content = await readFile(path, "utf8");
  if (!path.includes("node_modules")) projectStyles.push(content);
  return { path, base: dirname(path), content };
}

const entryCss = await readFile(stylesheetPath, "utf8");
const designSystem = await __unstable__loadDesignSystem(entryCss, {
  base: dirname(stylesheetPath),
  loadStylesheet,
});
projectStyles.push(entryCss);

for (const [key, entry] of designSystem.theme.entries()) {
  rootVars.set(key, entry.value);
}
// :root custom properties win over @theme defaults. Utilities such as
// rounded-lg emit var(--radius), and the dashboard sets that on :root.
for (const content of projectStyles) {
  for (const match of content.matchAll(/(--[-\w]+)\s*:\s*([^;]+);/g)) {
    rootVars.set(match[1], match[2].trim());
  }
}

const CANONICAL_OPTIONS = {
  rem: 16,
  collapse: false,
  logicalToPhysical: false,
};
const CLASS_FNS = new Set(["cn", "clsx", "cva", "twMerge", "twJoin"]);
const reported = new WeakSet();

function trimNum(value) {
  return String(Math.round(value * 1000) / 1000);
}

function resolveVars(value) {
  let current = value;
  for (let i = 0; i < 8; i += 1) {
    const next = current.replace(
      /var\(\s*(--[-\w]+)\s*(?:,[^)]*)?\)/g,
      (full, name) => rootVars.get(name) ?? full,
    );
    if (next === current) return current;
    current = next;
  }
  return current;
}

function remToPx(value) {
  return value.replace(
    /(-?\d*\.?\d+)rem\b/g,
    (_, raw) => `${trimNum(Number(raw) * 16)}px`,
  );
}

function evalPxExpr(input) {
  const source = input.replace(/\s+/g, "");
  if (!source.includes("px") || /[^0-9.px+\-*/()]/.test(source)) return null;
  let index = 0;

  function parseExpr() {
    let left = parseTerm();
    if (left == null) return null;
    while (source[index] === "+" || source[index] === "-") {
      const op = source[index];
      index += 1;
      const right = parseTerm();
      if (right == null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseFactor();
    if (left == null) return null;
    while (source[index] === "*" || source[index] === "/") {
      const op = source[index];
      index += 1;
      const right = parseFactor();
      if (right == null || (op === "/" && right === 0)) return null;
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  function parseFactor() {
    let sign = 1;
    if (source[index] === "+") index += 1;
    else if (source[index] === "-") {
      sign = -1;
      index += 1;
    }
    if (source[index] === "(") {
      index += 1;
      const nested = parseExpr();
      if (nested == null || source[index] !== ")") return null;
      index += 1;
      return sign * nested;
    }
    const start = index;
    while (
      (source[index] >= "0" && source[index] <= "9") ||
      source[index] === "."
    ) {
      index += 1;
    }
    if (index === start) return null;
    const number = Number(source.slice(start, index));
    if (!Number.isFinite(number)) return null;
    if (source.startsWith("px", index)) index += 2;
    return sign * number;
  }

  const value = parseExpr();
  if (value == null || index !== source.length) return null;
  return `${trimNum(value)}px`;
}

function simplifyCalc(value) {
  let current = value;
  for (let i = 0; i < 8; i += 1) {
    const next = current.replace(/calc\(([^()]*)\)/g, (full, inner) => {
      const evaluated = evalPxExpr(inner);
      return evaluated ?? full;
    });
    if (next === current) return current;
    current = next;
  }
  return current;
}

function normalizeCss(css) {
  return simplifyCalc(remToPx(resolveVars(css)));
}

function declarationKey(css) {
  const normalized = normalizeCss(css);
  const conditions = [
    ...normalized.matchAll(/@(?:media|supports|container)\s*([^{]*)/g),
  ].map((match) => match[1].replace(/\s+/g, ""));
  const pseudos = [
    ...normalized.matchAll(
      /::?(?:hover|focus-visible|focus-within|focus|active|disabled|visited|first-child|last-child|nth-child|before|after|placeholder|empty|checked)\b/g,
    ),
  ].map((match) => match[0]);
  const decls = [];
  for (const match of normalized.matchAll(/([-\w]+)\s*:\s*([^;{}]+);/g)) {
    const value = match[2].trim().replace(/\s+/g, "").replace(/0px/g, "0");
    decls.push(`${match[1]}:${value}`);
  }
  conditions.sort();
  pseudos.sort();
  decls.sort();
  return `${conditions.join("|")}#${pseudos.join(",")}#${decls.join(";")}`;
}

function equivalent(before, after) {
  const [left] = designSystem.candidatesToCss([before]);
  const [right] = designSystem.candidatesToCss([after]);
  if (!left || !right) return false;
  const leftKey = declarationKey(left);
  const rightKey = declarationKey(right);
  return leftKey.length > 0 && leftKey === rightKey;
}

export function rewriteClassText(text) {
  if (!text || text.includes("${")) return null;
  const parts = text.split(/(\s+)/);
  const tokens = [];
  const indexes = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i].trim()) {
      tokens.push(parts[i]);
      indexes.push(i);
    }
  }
  if (tokens.length === 0) return null;

  let changed = false;
  const next = tokens.map((token) => {
    const [canonical] = designSystem.canonicalizeCandidates(
      [token],
      CANONICAL_OPTIONS,
    );
    if (!canonical || canonical === token || !equivalent(token, canonical))
      return token;
    changed = true;
    return canonical;
  });
  if (!changed) return null;
  for (let i = 0; i < next.length; i += 1) parts[indexes[i]] = next[i];
  return parts.join("");
}

function calleeName(callee) {
  if (callee.type === "Identifier") return callee.name;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name;
  }
  return null;
}

function sourceText(context, node) {
  const code = context.sourceCode ?? context.getSourceCode?.();
  return code?.getText(node) ?? null;
}

function reportLiteral(context, node) {
  if (typeof node.value !== "string" || reported.has(node)) return;
  reported.add(node);
  const next = rewriteClassText(node.value);
  if (next == null) return;
  const raw = sourceText(context, node);
  const quote = raw?.[0] === "'" || raw?.[0] === '"' ? raw[0] : '"';
  const body = next.replaceAll("\\", "\\\\").replaceAll(quote, `\\${quote}`);
  context.report({
    node,
    message: `Use the canonical Tailwind class \`${next}\`.`,
    fix: (fixer) => fixer.replaceText(node, `${quote}${body}${quote}`),
  });
}

function reportTemplate(context, node) {
  // Oxlint's template-element range includes the `${}` delimiters, so
  // rewriting a quasi inside an interpolation deletes the expression.
  if (node.expressions.length > 0) return;
  reportQuasi(context, node.quasis[0]);
}

function reportQuasi(context, quasi) {
  if (!quasi || reported.has(quasi) || quasi.value.raw.includes("\\")) return;
  reported.add(quasi);
  const next = rewriteClassText(quasi.value.cooked ?? "");
  if (next == null || next.includes("`") || next.includes("${")) return;
  context.report({
    node: quasi,
    message: `Use the canonical Tailwind class \`${next.trim()}\`.`,
    fix: (fixer) => fixer.replaceText(quasi, next),
  });
}

function walk(node) {
  if (!node || typeof node !== "object") return;
  switch (node.type) {
    case "Literal":
      return { kind: "literal", node };
    case "TemplateLiteral":
      return { kind: "template", node };
    case "ConditionalExpression":
      return [walk(node.consequent), walk(node.alternate)];
    case "LogicalExpression":
      return [walk(node.left), walk(node.right)];
    case "ArrayExpression":
      return node.elements.map(walk);
    case "ObjectExpression":
      return node.properties.map((prop) => {
        if (prop.type === "Property" && !prop.computed) return walk(prop.value);
        if (prop.type === "SpreadElement") return walk(prop.argument);
        return null;
      });
    case "JSXExpressionContainer":
      return walk(node.expression);
    default:
      return null;
  }
}

function visitWalk(context, node) {
  const found = walk(node);
  const stack = [found];
  while (stack.length > 0) {
    const item = stack.pop();
    if (!item) continue;
    if (Array.isArray(item)) {
      stack.push(...item);
      continue;
    }
    if (item.kind === "literal") reportLiteral(context, item.node);
    else reportTemplate(context, item.node);
  }
}

function isClassBinding(name) {
  return /(?:^|_)class(?:name)?(?:$|_)|Class(?:Name)?$|CLASS(?:_|$)|(?:^|_)styles?$/i.test(
    name,
  );
}

const plugin = {
  meta: { name: "tailwind" },
  rules: {
    "canonical-classes": {
      meta: {
        type: "suggestion",
        fixable: "code",
        schema: [],
      },
      create(context) {
        return {
          JSXAttribute(node) {
            const name =
              node.name?.type === "JSXIdentifier" ? node.name.name : null;
            if (name !== "className" && name !== "class") return;
            visitWalk(context, node.value);
          },
          CallExpression(node) {
            if (!CLASS_FNS.has(calleeName(node.callee))) return;
            for (const arg of node.arguments) visitWalk(context, arg);
          },
          Property(node) {
            if (node.computed) return;
            const key =
              node.key.type === "Identifier"
                ? node.key.name
                : node.key.type === "Literal"
                  ? node.key.value
                  : null;
            if (key !== "className" && key !== "class") return;
            visitWalk(context, node.value);
          },
          VariableDeclarator(node) {
            if (node.id.type !== "Identifier" || !isClassBinding(node.id.name))
              return;
            visitWalk(context, node.init);
          },
        };
      },
    },
  },
};

export default plugin;
