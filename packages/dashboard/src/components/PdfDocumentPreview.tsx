/**
 * In-app PDF viewer via Mozilla PDF.js (react-pdf) — avoids Chrome's iframe
 * chrome and keeps look/controls consistent across browsers.
 *
 * Pages render windowed: only pages near the scroll viewport mount
 * ``<Page>`` (canvas + text + annotation layers); the rest stay as
 * size-accurate placeholders. Once mounted, pages stay mounted while
 * near the current page so scroll remounts do not leave blank canvases.
 * Mounting every page of a large PDF at once floods the DOM (one canvas
 * + two layers per page) and makes scrolling repaint constantly.
 */

import type { PdfDocumentPreviewProps } from "./pdfPreviewShared";
import { usePdfDocumentPreview } from "./usePdfDocumentPreview";
import { PdfDocumentPreviewBody } from "./PdfDocumentPreviewBody";

export type { PdfDocumentPreviewProps } from "./pdfPreviewShared";

export default function PdfDocumentPreview(props: PdfDocumentPreviewProps) {
  const kbPage = usePdfDocumentPreview(props);
  return <PdfDocumentPreviewBody kbPage={kbPage} />;
}
