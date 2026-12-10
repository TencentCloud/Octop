import BrandLoading from "../BrandLoading";

/** Suspense fallback for lazy route chunks: the shared brand lockup. */
export default function PageLoading() {
  return (
    <div className="relative min-h-0 flex-1 animate-[octop-page-loading-fade-in_160ms_ease-out_140ms_both] motion-reduce:animate-none">
      <BrandLoading />
    </div>
  );
}
