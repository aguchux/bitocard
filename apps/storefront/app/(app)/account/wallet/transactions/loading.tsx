import { SkeletonGroup, SkeletonHeading, SkeletonRows } from "@/components/skeleton";

/** Shown the moment this page is asked for, in its place, while it loads. */
export default function Loading() {
  return (
    <SkeletonGroup label="Loading your transactions" className="mx-auto w-full max-w-3xl">
      <div className="space-y-6">
        <SkeletonHeading />
        <SkeletonRows rows={8} />
      </div>
    </SkeletonGroup>
  );
}
