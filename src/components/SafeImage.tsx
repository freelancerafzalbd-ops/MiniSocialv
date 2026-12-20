import React, { useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';

interface SafeImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallbackText?: string;
}

export const SafeImage: React.FC<SafeImageProps> = ({ src, alt, className = '', fallbackText }) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className={`flex flex-col items-center justify-center bg-[#23262F] text-[#A0A4AE] ${className}`}>
        {fallbackText ? (
          <span className="font-semibold text-white/90 text-sm">{fallbackText.slice(0, 2).toUpperCase()}</span>
        ) : (
          <ImageIcon className="h-6 w-6 opacity-60" />
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
    />
  );
};

export const UserAvatar: React.FC<{ src?: string | null; name: string; size?: 'sm' | 'md' | 'lg' }> = ({
  src,
  name,
  size = 'md',
}) => {
  const sizeClass = size === 'sm' ? 'h-8 w-8 text-xs' : size === 'lg' ? 'h-14 w-14 text-base' : 'h-10 w-10 text-sm';
  return (
    <SafeImage
      src={src}
      alt={`${name} avatar`}
      fallbackText={name}
      className={`${sizeClass} rounded-full object-cover shrink-0 border border-[#2A2E39]`}
    />
  );
};
