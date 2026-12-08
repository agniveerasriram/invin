import React from 'react';
import { BrandLogo } from './BrandLogo';

interface PageLoaderProps {
  label?: string;
  fullScreen?: boolean;
}

export function PageLoader({ label = 'Loading next page...', fullScreen = false }: PageLoaderProps) {
  return (
    <div
      className={fullScreen ? 'page-loader page-loader-full' : 'page-loader'}
      role="status"
      aria-live="polite"
    >
      <div className="page-loader-inner">
        {fullScreen ? <BrandLogo size={44} /> : null}
        <span className="spinner" aria-hidden="true" />
        <span style={{ fontWeight: 600, fontSize: '0.94rem' }}>{label}</span>
      </div>
    </div>
  );
}
