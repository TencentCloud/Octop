import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { FullscreenImagePreview } from "./FullscreenImagePreview";

export interface PreviewImage {
  src: string;
  name?: string;
  filename?: string;
  size?: number;
  mediaType?: string;
  workspacePath?: string;
}

interface ImagePreviewContextValue {
  open: (
    images: PreviewImage[],
    index: number,
    thumbnail?: HTMLImageElement | null,
  ) => void;
  addToComposer?: (image: PreviewImage) => void;
}

const ImagePreviewContext = createContext<ImagePreviewContextValue | null>(
  null,
);

export function useImagePreview() {
  return useContext(ImagePreviewContext);
}

export function ImagePreviewProvider({
  children,
  scope,
  addToComposer,
}: {
  children: ReactNode;
  scope: string;
  addToComposer?: ImagePreviewContextValue["addToComposer"];
}) {
  const [gallery, setGallery] = useState<{
    images: PreviewImage[];
    index: number;
    scope: string;
    thumbnail?: HTMLImageElement | null;
  } | null>(null);
  if (gallery && gallery.scope !== scope) setGallery(null);
  const value = useMemo<ImagePreviewContextValue>(
    () => ({
      open: (images, index, thumbnail) => {
        if (images[index]?.src) setGallery({ images, index, scope, thumbnail });
      },
      addToComposer,
    }),
    [addToComposer, scope],
  );

  return (
    <ImagePreviewContext.Provider value={value}>
      {children}
      {gallery?.scope === scope && (
        <FullscreenImagePreview
          images={gallery.images}
          initialIndex={gallery.index}
          thumbnail={gallery.thumbnail}
          onClose={() => setGallery(null)}
        />
      )}
    </ImagePreviewContext.Provider>
  );
}
