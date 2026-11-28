import { SkeletonDetail, SkeletonGroup } from "@/components/skeleton";

/** Shown the moment this page is asked for, in its place, while it loads. */
export default function Loading() {
  return (
    <SkeletonGroup label="Loading this question" className="mx-auto w-full max-w-3xl">
      <div className="space-y-6">
        <SkeletonDetail lines={3} />
      </div>
    </SkeletonGroup>
  );
}
