import { motion, useReducedMotion } from "motion/react";
import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Minus,
  Plus,
  X,
} from "lucide-react";
import { cn, Spinner } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useAuthImageSrc } from "@/hooks/useAuthImageSrc";
import { chromeEndPadValue, chromeStartPadValue } from "@/utils/desktopChrome";
import { formatAttachmentSize } from "@/pages/Chat/utils/attachmentRules";
import {
  copyImage,
  previewImageFilename,
  readPreviewImage,
  saveImage,
} from "./imageFiles";
import type { PreviewImage } from "./ImagePreviewContext";
import { animateThumbnail, PREVIEW_TRANSITION } from "./thumbnailTransition";

const ZOOM_LEVELS = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8];
const ACTION_CLASS =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-white/75 hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-30 [&>svg]:size-4";

export function FullscreenImagePreview({
  images,
  initialIndex,
  thumbnail,
  onClose,
}: {
  images: PreviewImage[];
  initialIndex: number;
  thumbnail?: HTMLImageElement | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const transitionCleanup = useRef<(() => void) | undefined>(undefined);
  const hasOpened = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(initialIndex);
  const [attempt, setAttempt] = useState(0);
  const [closing, setClosing] = useState(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-image-preview-close]")?.focus();
    return () => {
      transitionCleanup.current?.();
      transitionCleanup.current = undefined;
      hasOpened.current = false;
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  const onImageReady = useCallback(
    (image: HTMLImageElement) => {
      const dialog = dialogRef.current;
      if (hasOpened.current || !dialog?.open || closing) return;
      hasOpened.current = true;
      if (thumbnail && !reducedMotion && index === initialIndex) {
        transitionCleanup.current = animateThumbnail(
          dialog,
          thumbnail,
          image,
          false,
        );
      }
    },
    [closing, index, initialIndex, reducedMotion, thumbnail],
  );

  const close = () => {
    if (closing) return;
    if (reducedMotion) {
      onClose();
      return;
    }
    transitionCleanup.current?.();
    const dialog = dialogRef.current;
    const image = dialog?.querySelector<HTMLImageElement>(
      "[data-preview-image]",
    );
    if (dialog && image && thumbnail && index === initialIndex) {
      transitionCleanup.current = animateThumbnail(
        dialog,
        thumbnail,
        image,
        true,
      );
    }
    setClosing(true);
  };

  const navigate = (offset: number) => {
    if (closing) return;
    transitionCleanup.current?.();
    setIndex((current) =>
      Math.max(0, Math.min(images.length - 1, current + offset)),
    );
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-label={t("chat.imagePreview.title")}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-white backdrop:bg-transparent"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          navigate(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[#0b0b0d]/93"
        initial={{ opacity: reducedMotion ? 1 : 0 }}
        animate={{ opacity: closing ? 0 : 1 }}
        transition={reducedMotion ? { duration: 0 } : PREVIEW_TRANSITION}
        onAnimationComplete={() => {
          if (closing) onClose();
        }}
      />
      <motion.div
        className={cn("relative h-full", closing && "pointer-events-none")}
        inert={closing}
        initial={false}
        animate={{ opacity: closing ? 0 : 1 }}
        transition={PREVIEW_TRANSITION}
      >
        <PreviewPage
          key={`${index}-${attempt}`}
          image={images[index]}
          index={index}
          count={images.length}
          navigate={navigate}
          onImageReady={onImageReady}
          closeButton={
            <button
              type="button"
              data-image-preview-close=""
              aria-label={t("common.close")}
              title={t("common.close")}
              className={ACTION_CLASS}
              onClick={close}
            >
              <X />
            </button>
          }
          retry={() => setAttempt((current) => current + 1)}
        />
      </motion.div>
    </dialog>,
    document.body,
  );
}

function PreviewPage({
  image,
  index,
  count,
  navigate,
  onImageReady,
  closeButton,
  retry,
}: {
  image: PreviewImage;
  index: number;
  count: number;
  navigate: (offset: number) => void;
  onImageReady: (image: HTMLImageElement) => void;
  closeButton: React.ReactNode;
  retry: () => void;
}) {
  const { t } = useTranslation();
  const { src, loadState } = useAuthImageSrc(image.src, image.filename);
  const imageRef = useRef<HTMLImageElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const blobRef = useRef<Promise<Blob> | null>(null);
  const feedbackTimer = useRef<number | undefined>(undefined);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [size, setSize] = useState(image.size);
  const [zoom, setZoom] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [feedback, setFeedback] = useState<
    "copied" | "copyFailed" | "saveFailed" | null
  >(null);
  const filename = previewImageFilename(image.src, image.filename);
  const name =
    image.name ||
    image.filename ||
    (filename !== "image"
      ? filename
      : t("chat.imagePreview.numbered", { number: index + 1 }));
  const ready = dimensions.width > 0 && !failed && loadState === "ready";
  const fit =
    ready && viewport.width && viewport.height
      ? Math.min(
          1,
          viewport.width / dimensions.width,
          viewport.height / dimensions.height,
        )
      : 1;
  const scale = Math.max(fit, zoom ?? fit);
  const nextZoom = ZOOM_LEVELS.find((level) => level > scale + 0.001);
  const prevZoom = Math.max(
    fit,
    ...ZOOM_LEVELS.filter((level) => level < scale - 0.001),
  );
  const sizeLabel = formatAttachmentSize(size);
  const error = loadState === "error" || failed;

  useLayoutEffect(() => {
    const viewportElement = viewportRef.current;
    if (!viewportElement) return;
    const dialog = viewportElement.closest("dialog");
    if (dialog?.open && !dialog.contains(document.activeElement)) {
      dialog.querySelector<HTMLElement>("[data-image-preview-close]")?.focus();
    }
    const measure = () => {
      setViewport({
        width: viewportElement.clientWidth,
        height: viewportElement.clientHeight,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewportElement);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const image = imageRef.current;
    if (ready && viewport.width && viewport.height && image)
      onImageReady(image);
  }, [onImageReady, ready, viewport.height, viewport.width]);

  useEffect(() => () => window.clearTimeout(feedbackTimer.current), []);

  const getBlob = useCallback(() => {
    if (!blobRef.current) {
      blobRef.current = readPreviewImage(src, image.filename).catch(
        (error: unknown) => {
          blobRef.current = null;
          throw error;
        },
      );
    }
    return blobRef.current;
  }, [src, image.filename]);

  useEffect(() => {
    if (!ready || !src || image.size !== undefined) return;
    let active = true;
    void getBlob().then(
      (blob) => {
        if (active) setSize(blob.size);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [getBlob, image.size, ready, src]);

  function showFeedback(value: NonNullable<typeof feedback>) {
    window.clearTimeout(feedbackTimer.current);
    setFeedback(value);
    feedbackTimer.current = window.setTimeout(() => setFeedback(null), 2400);
  }

  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)_auto]">
      <header
        className="flex h-11 items-center justify-between gap-3"
        style={{
          paddingInlineStart: chromeStartPadValue(12),
          paddingInlineEnd: chromeEndPadValue(12),
        }}
      >
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs leading-tight">
          <span className="max-w-full truncate font-medium" title={name}>
            {name}
          </span>
          {(ready || sizeLabel) && (
            <span className="shrink-0 text-white/55">
              {[
                ready ? `${dimensions.width} × ${dimensions.height}` : "",
                sizeLabel,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1" data-octop-no-drag="">
          <button
            type="button"
            aria-label={t("chat.imagePreview.copy")}
            title={t(
              feedback === "copied"
                ? "chat.imagePreview.copied"
                : "chat.imagePreview.copy",
            )}
            disabled={!ready}
            className={cn(
              ACTION_CLASS,
              feedback === "copied" &&
                "bg-emerald-400/15 text-emerald-300 ring-1 ring-inset ring-emerald-300/25 hover:text-emerald-200",
            )}
            onClick={() => {
              if (imageRef.current) {
                void copyImage(imageRef.current, getBlob).then(
                  () => {
                    if (viewportRef.current) showFeedback("copied");
                  },
                  () => {
                    if (viewportRef.current) showFeedback("copyFailed");
                  },
                );
              }
            }}
          >
            {feedback === "copied" ? <Check /> : <Copy />}
          </button>
          <button
            type="button"
            aria-label={t("chat.imagePreview.save")}
            title={t("chat.imagePreview.save")}
            disabled={!ready}
            className={ACTION_CLASS}
            onClick={() => {
              void saveImage(filename, getBlob).catch((error: unknown) => {
                if (
                  viewportRef.current &&
                  !(
                    error instanceof DOMException && error.name === "AbortError"
                  )
                ) {
                  showFeedback("saveFailed");
                }
              });
            }}
          >
            <Download />
          </button>
          <span aria-hidden className="mx-1 h-4 w-px bg-white/15" />
          {closeButton}
        </div>
      </header>
      <div
        ref={viewportRef}
        className="mx-3 my-2 flex min-h-0 min-w-0 overflow-auto overscroll-contain sm:mx-6"
      >
        {error ? (
          <div className="m-auto flex flex-col items-center gap-3 text-sm text-white/70">
            {t("chat.imageLoadFailed")}
            <button
              type="button"
              onClick={retry}
              className="rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/20"
            >
              {t("chat.imagePreview.retry")}
            </button>
          </div>
        ) : (
          <>
            {!ready && <Spinner className="m-auto size-5 text-white/70" />}
            {src && (
              <img
                ref={imageRef}
                data-preview-image=""
                src={src}
                alt={name}
                draggable={false}
                onLoad={(event) => {
                  const { naturalWidth: width, naturalHeight: height } =
                    event.currentTarget;
                  setDimensions({ width, height });
                }}
                onError={() => setFailed(true)}
                className={cn(
                  "m-auto block max-w-none shrink-0 select-none",
                  !ready && "invisible absolute",
                )}
                style={{
                  width: ready ? dimensions.width * scale : 0,
                  height: ready ? dimensions.height * scale : 0,
                }}
              />
            )}
          </>
        )}
      </div>
      <footer className="relative flex justify-center pb-[max(10px,env(safe-area-inset-bottom))]">
        <div
          role="status"
          className="pointer-events-none absolute bottom-full mb-2"
        >
          {feedback && (
            <div
              className={cn(
                "flex items-center gap-1.5 whitespace-nowrap rounded-full border bg-[#222225] px-3 py-1.5 text-xs",
                feedback === "copied"
                  ? "border-emerald-300/25"
                  : "border-white/12",
              )}
            >
              {feedback === "copied" && (
                <Check className="size-3.5 text-emerald-300" />
              )}
              {t(`chat.imagePreview.${feedback}`)}
            </div>
          )}
        </div>
        <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#222225] p-1 shadow-lg">
          {count > 1 && (
            <>
              <button
                type="button"
                title={t("chat.imagePreview.previous")}
                aria-label={t("chat.imagePreview.previous")}
                disabled={index === 0}
                className={ACTION_CLASS}
                onClick={() => navigate(-1)}
              >
                <ChevronLeft />
              </button>
              <span
                aria-live="polite"
                className="min-w-10 whitespace-nowrap text-center text-xs text-white/80 tabular-nums"
              >
                {index + 1} / {count}
              </span>
              <button
                type="button"
                title={t("chat.imagePreview.next")}
                aria-label={t("chat.imagePreview.next")}
                disabled={index === count - 1}
                className={ACTION_CLASS}
                onClick={() => navigate(1)}
              >
                <ChevronRight />
              </button>
              <span aria-hidden className="mx-1 h-4 w-px bg-white/15" />
            </>
          )}
          <button
            type="button"
            title={t("chat.imagePreview.zoomOut")}
            aria-label={t("chat.imagePreview.zoomOut")}
            disabled={!ready || scale <= fit}
            className={ACTION_CLASS}
            onClick={() => setZoom(prevZoom)}
          >
            <Minus />
          </button>
          <button
            type="button"
            title={t(
              scale > fit
                ? "chat.imagePreview.fit"
                : "chat.imagePreview.actualSize",
            )}
            aria-label={t(
              scale > fit
                ? "chat.imagePreview.fit"
                : "chat.imagePreview.actualSize",
            )}
            disabled={!ready || (fit === 1 && scale === 1)}
            className={cn(ACTION_CLASS, "w-12 text-xs tabular-nums")}
            onClick={() => setZoom(scale > fit ? null : 1)}
          >
            {ready ? `${Math.round(scale * 100)}%` : "—"}
          </button>
          <button
            type="button"
            title={t("chat.imagePreview.zoomIn")}
            aria-label={t("chat.imagePreview.zoomIn")}
            disabled={!ready || nextZoom === undefined}
            className={ACTION_CLASS}
            onClick={() => setZoom(nextZoom ?? null)}
          >
            <Plus />
          </button>
        </div>
      </footer>
    </div>
  );
}
