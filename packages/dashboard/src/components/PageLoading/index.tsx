import BrandLoading from "../BrandLoading";

/** Suspense fallback for lazy route chunks: the shared brand lockup. */
export default function PageLoading() {
  return (
    <div className="flex flex-1 items-center justify-center animate-[octop-page-loading-fade-in_160ms_ease-out_140ms_both] motion-reduce:animate-none">
      <BrandLoading />
    </div>
  );
}
