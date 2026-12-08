import React from 'react';

interface BrandLogoProps {
  size?: number;
  title?: string;
}

export function BrandLogo({ size = 36, title }: BrandLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ flexShrink: 0, display: 'block' }}
    >
      {title ? <title>{title}</title> : null}
      <rect width="64" height="64" rx="14" fill="var(--brand)" />
      <path
        d="M32 11L51 21.5V42.5L32 53L13 42.5V21.5L32 11Z"
        fill="rgb(15 23 42 / 0.25)"
        stroke="var(--brand-contrast)"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path
        d="M13 21.5L32 32L51 21.5"
        stroke="var(--brand-contrast)"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path
        d="M32 32V53"
        stroke="var(--brand-contrast)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <rect x="19" y="37" width="3" height="8" rx="1" fill="var(--brand-contrast)" opacity="0.88" />
      <rect x="24" y="37" width="2" height="8" rx="1" fill="var(--brand-contrast)" opacity="0.88" />
      <rect x="38" y="37" width="2.5" height="8" rx="1" fill="#38bdf8" />
      <rect x="43" y="37" width="3" height="8" rx="1" fill="#38bdf8" />
      <circle cx="48" cy="17" r="4.2" fill="#38bdf8" />
    </svg>
  );
}
