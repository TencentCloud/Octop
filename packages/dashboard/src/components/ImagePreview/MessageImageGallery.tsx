import { useCallback, useRef, useState } from "react";
import { Copy, Plus } from "lucide-react";
import { cn, Dropdown, message } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useAuthImageSrc } from "@/hooks/useAuthImageSrc";
import {
  copyImage,
  previewImageFilename,
  readPreviewImage,
} from "./imageFiles";
import { useImagePreview, type PreviewImage } from "./ImagePreviewContext";

import { MESSAGE_IMAGE_DRAG_MIME } from "@/pages/Chat/utils/droppedFiles";

const CHECKERBOARD_CLASS =
  "bg-muted bg-[repeating-conic-gradient(var(--border)_0%_25%,transparent_0%_50%)] bg-size-[16px_16px]";

export function MessageImageGallery({
  images,
  sent = false,
  inline = false,
}: {
  images: PreviewImage[];
  sent?: boolean;
  inline?: boolean;
}) {
  const preview = useImagePreview();
  if (!preview || !images.length) return null;
  const grid = !sent && images.length > 1;
  const visibleImages = grid ? images.slice(0, 3) : images;
  return (
    <span
      className={cn(
        "my-1 inline-block max-w-full align-top",
        grid && "w-[min(100%,36rem)]",
        sent && "w-[min(100%,36rem)]",
      )}
    >
      <span
        className={cn(
          grid && "grid grid-cols-3 gap-2",
          sent && "flex flex-wrap items-start gap-2",
        )}
      >
        {visibleImages.map((image, index) => (
          <MessageImageTile
            key={`${index}-${image.src}`}
            image={image}
            index={index}
            grid={grid}
            sent={sent}
            inline={inline}
            remaining={grid && index === 2 ? images.length - 3 : 0}
            onOpen={(thumbnail) => preview.open(images, index, thumbnail)}
            onAdd={preview.addToComposer}
          />
        ))}
      </span>
    </span>
  );
}

function MessageImageTile({
  image,
  index,
  grid,
  sent,
  inline,
  remaining,
  onOpen,
  onAdd,
}: {
  image: PreviewImage;
  index: number;
  grid: boolean;
  sent: boolean;
  inline: boolean;
  remaining: number;
  onOpen: (thumbnail: HTMLImageElement | null) => void;
  onAdd?: (image: PreviewImage) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <MessageImageTileContent
      key={attempt}
      {...{
        image,
        index,
        grid,
        sent,
        inline,
        remaining,
        onOpen,
        onAdd,
      }}
      retry={() => setAttempt((current) => current + 1)}
    />
  );
}

function MessageImageTileContent({
  image,
  index,
  grid,
  sent,
  inline,
  remaining,
  onOpen,
  onAdd,
  retry,
}: {
  image: PreviewImage;
  index: number;
  grid: boolean;
  sent: boolean;
  inline: boolean;
  remaining: number;
  onOpen: (thumbnail: HTMLImageElement | null) => void;
  onAdd?: (image: PreviewImage) => void;
  retry: () => void;
}) {
  const { t } = useTranslation();
  const { src, loadState } = useAuthImageSrc(image.src, image.filename);
  const imageRef = useRef<HTMLImageElement>(null);
  const [dimensions, setDimensions] = useState("");
  const [failed, setFailed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const filename = previewImageFilename(image.src, image.filename);
  const name =
    image.name ||
    image.filename ||
    (filename !== "image"
      ? filename
      : t("chat.imagePreview.numbered", { number: index + 1 }));
  const copy = useCallback(() => {
    const img = imageRef.current;
    if (!img?.naturalWidth) return;
    void copyImage(img, () => readPreviewImage(src, filename)).then(
      () => message.success(t("chat.imagePreview.copied")),
      () => message.error(t("chat.imagePreview.copyFailed")),
    );
  }, [filename, src, t]);
  const add = () => onAdd?.({ ...image, filename });
  const error =
    failed || loadState === "error" || (loadState !== "loading" && !src);
  const tileClass = cn(
    CHECKERBOARD_CLASS,
    "relative block max-w-full overflow-hidden rounded-xl ring-1 ring-inset ring-border/50",
    grid && "aspect-square w-full",
  );

  if (error) {
    return (
      <button
        type="button"
        title={t("chat.imagePreview.retry")}
        onClick={retry}
        className={cn(tileClass, "min-h-16 px-2 text-xs text-muted-foreground")}
      >
        {t("chat.imageLoadFailed")}
        <span className="block underline">{t("chat.imagePreview.retry")}</span>
      </button>
    );
  }

  const thumbnail = (
    <button
      type="button"
      className={cn(
        "relative block max-w-full cursor-zoom-in rounded-xl p-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
        grid && "size-full",
      )}
      draggable={Boolean(onAdd && dimensions)}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData(
          MESSAGE_IMAGE_DRAG_MIME,
          JSON.stringify({
            url: image.src,
            filename,
            workspacePath: image.workspacePath,
            mediaType: image.mediaType,
          }),
        );
      }}
      aria-label={name}
      onClick={() => onOpen(imageRef.current)}
      onContextMenu={(event) => {
        if (!dimensions) return;
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      {src ? (
        <img
          ref={imageRef}
          src={src}
          alt=""
          draggable={false}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            setDimensions(`${naturalWidth} × ${naturalHeight}`);
          }}
          onError={() => setFailed(true)}
          className={cn(
            "m-0! block h-auto max-w-full object-contain",
            grid
              ? "size-full object-cover"
              : sent
                ? "max-h-44 max-w-[min(18rem,60vw)]"
                : "max-h-[min(58vh,32rem)]",
          )}
        />
      ) : (
        <span className="block min-h-16 min-w-20 animate-pulse bg-muted" />
      )}
      {remaining > 0 && (
        <span className="pointer-events-none absolute right-2 bottom-2 rounded-full bg-black/75 px-2 py-1 text-xs text-white">
          +{remaining}
        </span>
      )}
    </button>
  );

  return (
    <span className={cn("block min-w-0 max-w-full", sent && "w-fit")}>
      <span className={cn(tileClass, "group/image", !grid && "w-fit")}>
        <Dropdown
          open={menuOpen}
          onOpenChange={(open) => {
            if (!open) setMenuOpen(false);
          }}
          trigger={["contextMenu"]}
          className={grid ? "size-full" : undefined}
          menu={{
            items: [
              ...(onAdd
                ? [
                    {
                      key: "add",
                      label: t("chat.imagePreview.add"),
                      onClick: add,
                    },
                  ]
                : []),
              {
                key: "copy",
                label: t("chat.imagePreview.copy"),
                onClick: copy,
              },
            ],
          }}
        >
          {thumbnail}
        </Dropdown>
        {dimensions && (
          <span className="absolute top-1.5 right-1.5 hidden gap-0.5 rounded-md bg-black/70 p-0.5 text-white [@media(hover:hover)]:group-hover/image:flex group-focus-within/image:flex">
            {onAdd && (
              <ImageAction label={t("chat.imagePreview.add")} onClick={add}>
                <Plus size={14} />
              </ImageAction>
            )}
            <ImageAction label={t("chat.imagePreview.copy")} onClick={copy}>
              <Copy size={13} />
            </ImageAction>
          </span>
        )}
      </span>
      {!grid && !sent && !inline && dimensions && (
        <span
          className="mt-1 block truncate text-xs text-muted-foreground"
          title={name}
        >
          {name} · {dimensions}
        </span>
      )}
    </span>
  );
}

function ImageAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="flex size-7 items-center justify-center rounded hover:bg-white/20 focus-visible:bg-white/20"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
