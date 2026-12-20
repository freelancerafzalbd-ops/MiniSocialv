import React from 'react';

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`animate-pulse rounded-xl bg-[#23262F] ${className}`} aria-hidden="true" />
);

export const CardSkeleton: React.FC = () => (
  <div className="rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-5 space-y-3">
    <SkeletonBlock className="h-4 w-1/3" />
    <SkeletonBlock className="h-7 w-1/2" />
    <SkeletonBlock className="h-3 w-2/3" />
  </div>
);
