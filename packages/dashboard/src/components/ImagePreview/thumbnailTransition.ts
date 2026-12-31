import { animate, type Transition } from "motion/react";

export const PREVIEW_TRANSITION = {
  duration: 0.4,
  ease: [0.22, 1, 0.36, 1],
} satisfies Transition;

function clippedInsets(image: HTMLImageElement, rect: DOMRect): string {
  let top = 0;
  let right = window.innerWidth;
  let bottom = window.innerHeight;
  let left = 0;

  for (let node = image.parentElement; node; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const clip = node.getBoundingClientRect();
    if (overflowX !== "visible") {
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
    if (overflowY !== "visible") {
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
  }

  const inset = (pixels: number, size: number) =>
    `${Math.min(100, Math.max(0, (pixels / size) * 100))}%`;
  return `inset(${inset(top - rect.top, rect.height)} ${inset(rect.right - right, rect.width)} ${inset(rect.bottom - bottom, rect.height)} ${inset(left - rect.left, rect.width)})`;
}

export function animateThumbnail(
  dialog: HTMLDialogElement,
  thumbnail: HTMLImageElement,
  fullImage: HTMLImageElement,
  closing: boolean,
): (() => void) | undefined {
  if (!thumbnail.isConnected || !thumbnail.naturalWidth) return;
  const small = thumbnail.getBoundingClientRect();
  const large = fullImage.getBoundingClientRect();
  if (!small.width || !small.height || !large.width || !large.height) return;
  if (
    small.bottom <= 0 ||
    small.top >= innerHeight ||
    small.right <= 0 ||
    small.left >= innerWidth
  )
    return;

  const ghost = document.createElement("img");
  ghost.src = fullImage.currentSrc || fullImage.src;
  ghost.alt = "";
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    position: "fixed",
    zIndex: "1",
    top: "0",
    left: "0",
    maxWidth: "none",
    transformOrigin: "top left",
    pointerEvents: "none",
    objectFit: "cover",
  });

  const keyframes = [small, large].map((rect, index) => ({
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    borderRadius: index ? "0px" : "12px",
    clipPath: clippedInsets(index ? fullImage : thumbnail, rect),
  }));
  if (closing) keyframes.reverse();
  const start = keyframes[0];
  Object.assign(ghost.style, {
    transform: `translate(${start.x}px, ${start.y}px)`,
    width: `${start.width}px`,
    height: `${start.height}px`,
    borderRadius: start.borderRadius,
    clipPath: start.clipPath,
  });

  const visibility = fullImage.style.visibility;
  fullImage.style.visibility = "hidden";
  dialog.appendChild(ghost);

  const playback = animate(
    ghost,
    {
      x: keyframes.map((frame) => frame.x),
      y: keyframes.map((frame) => frame.y),
      width: keyframes.map((frame) => frame.width),
      height: keyframes.map((frame) => frame.height),
      borderRadius: keyframes.map((frame) => frame.borderRadius),
      clipPath: keyframes.map((frame) => frame.clipPath),
    },
    PREVIEW_TRANSITION,
  );

  const cleanup = () => {
    if (!ghost.isConnected) return;
    ghost.remove();
    fullImage.style.visibility = visibility;
  };
  void playback.then(() => {
    cleanup();
  });
  return () => {
    playback.stop();
    cleanup();
  };
}
