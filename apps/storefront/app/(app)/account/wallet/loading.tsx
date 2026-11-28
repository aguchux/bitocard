import { SkeletonBalance, SkeletonGroup, SkeletonRows } from "@/components/skeleton";

/** Shown the moment this page is asked for, in its place, while it loads. */
export default function Loading() {
  return (
    <SkeletonGroup label="Loading your wallet" className="mx-auto w-full max-w-3xl">
      <div className="space-y-6">
        <SkeletonBalance />
        <SkeletonRows rows={3} />
      </div>
    </SkeletonGroup>
  );
}
