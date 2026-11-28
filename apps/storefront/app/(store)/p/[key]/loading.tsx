import { SkeletonGroup, SkeletonProduct } from "@/components/skeleton";

/** Shown the moment this page is asked for, in its place, while it loads. */
export default function Loading() {
  return (
    <SkeletonGroup label="Loading this product" className="w-full pb-10">
      <div className="space-y-6">
        <SkeletonProduct />
      </div>
    </SkeletonGroup>
  );
}
