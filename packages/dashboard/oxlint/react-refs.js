function isComponentOrHookName(name) {
  if (!name) return false;
  return /^use[A-Z0-9_]/.test(name) || /^[A-Z]/.test(name);
}

function getCalleeName(callee) {
  if (!callee) return null;
  if (callee.type === "Identifier") return callee.name;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property?.type === "Identifier"
  ) {
    return callee.property.name;
  }
  return null;
}

function isMemoOrForwardRefCall(node) {
  if (!node || node.type !== "CallExpression") return false;
  const name = getCalleeName(node.callee);
  return name === "memo" || name === "forwardRef";
}

function isUseMemoCallback(node) {
  const parent = node.parent;
  if (!parent || parent.type !== "CallExpression") return false;
  if (parent.arguments?.[0] !== node) return false;
  return getCalleeName(parent.callee) === "useMemo";
}

function getFunctionComponentOrHookKind(node) {
  if (
    node.type === "FunctionDeclaration" &&
    isComponentOrHookName(node.id?.name)
  ) {
    return "render";
  }
  if (
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  ) {
    const parent = node.parent;
    if (
      parent?.type === "VariableDeclarator" &&
      parent.id?.type === "Identifier" &&
      isComponentOrHookName(parent.id.name)
    ) {
      return "render";
    }
    if (
      parent?.type === "CallExpression" &&
      parent.arguments?.[0] === node &&
      isMemoOrForwardRefCall(parent)
    ) {
      return "render";
    }
    if (isUseMemoCallback(node)) {
      return "useMemo";
    }
  }
  return null;
}

function isCurrentMember(node) {
  return (
    node?.type === "MemberExpression" &&
    !node.computed &&
    node.property?.type === "Identifier" &&
    node.property.name === "current"
  );
}

const MESSAGE =
  "Do not mutate `ref.current` during render. Read store.getState(), use useEffectEvent for effect-only logic, useCommittedRef / useLayoutEffect for committed mirrors, or useState for render latches.";

const plugin = {
  meta: { name: "react-refs" },
  rules: {
    "no-render-write": {
      meta: {
        type: "problem",
        schema: [],
      },
      create(context) {
        // Stack tracks whether each enclosing function scope runs during render.
        const renderScopeStack = [];

        function enterFunction(node) {
          const kind = getFunctionComponentOrHookKind(node);
          if (kind === "render") {
            renderScopeStack.push(true);
          } else if (kind === "useMemo") {
            const enclosingRender =
              renderScopeStack.length > 0 &&
              renderScopeStack[renderScopeStack.length - 1];
            renderScopeStack.push(enclosingRender);
          } else {
            renderScopeStack.push(false);
          }
        }

        function exitFunction() {
          renderScopeStack.pop();
        }

        function inRenderScope() {
          return (
            renderScopeStack.length > 0 &&
            renderScopeStack[renderScopeStack.length - 1]
          );
        }

        function checkWrite(node, target) {
          if (!inRenderScope()) return;
          if (!isCurrentMember(target)) return;
          context.report({
            node,
            message: MESSAGE,
          });
        }

        return {
          FunctionDeclaration: enterFunction,
          "FunctionDeclaration:exit": exitFunction,
          FunctionExpression: enterFunction,
          "FunctionExpression:exit": exitFunction,
          ArrowFunctionExpression: enterFunction,
          "ArrowFunctionExpression:exit": exitFunction,
          AssignmentExpression(node) {
            checkWrite(node, node.left);
          },
          UpdateExpression(node) {
            checkWrite(node, node.argument);
          },
        };
      },
    },
  },
};

export default plugin;
