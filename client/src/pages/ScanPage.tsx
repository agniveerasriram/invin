import React from 'react';
import { ScanIdentifyHub } from '../components/ScanIdentifyHub';

export function ScanPage() {
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Scan &amp; Identify Hub</h1>
          <p className="page-subtitle">
            Real-time 1D barcode &amp; QR camera scanner, USB wedge entry, stock adjustment, and code binding.
          </p>
        </div>
      </div>

      <ScanIdentifyHub initialMode="manual" />
    </div>
  );
}
