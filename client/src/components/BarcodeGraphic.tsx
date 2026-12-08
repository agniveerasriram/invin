import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';

interface BarcodeGraphicProps {
  value: string;
  mode?: 'barcode' | 'qr';
  label?: string;
}

export function BarcodeGraphic({ value, mode = 'barcode', label }: BarcodeGraphicProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (!value) return;

    if (mode === 'barcode' && svgRef.current) {
      try {
        const isEan13 = /^\d{13}$/.test(value);
        JsBarcode(svgRef.current, value, {
          format: isEan13 ? 'EAN13' : 'CODE128',
          lineColor: '#0f172a',
          background: '#ffffff',
          width: 1.8,
          height: 52,
          displayValue: true,
          fontSize: 13,
          margin: 8,
        });
      } catch {
        try {
          JsBarcode(svgRef.current, value, {
            format: 'CODE128',
            lineColor: '#0f172a',
            background: '#ffffff',
            width: 1.8,
            height: 52,
            displayValue: true,
            fontSize: 13,
            margin: 8,
          });
        } catch {
          setError('Unable to encode barcode format');
        }
      }
    } else if (mode === 'qr' && canvasRef.current) {
      QRCode.toCanvas(canvasRef.current, value, { width: 132, margin: 1 })
        .catch(() => setError('Unable to generate QR code'));
    }
  }, [value, mode]);

  if (!value) return null;

  return (
    <div
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        background: '#ffffff',
        color: '#0f172a',
        padding: '0.5rem 0.75rem',
        borderRadius: '8px',
        border: '1px solid #cbd5e1',
      }}
    >
      {label ? (
        <span style={{ fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.2rem' }}>{label}</span>
      ) : null}
      {error ? (
        <span style={{ fontSize: '0.75rem', color: '#991b1b' }}>{error}</span>
      ) : mode === 'barcode' ? (
        <svg ref={svgRef} role="img" aria-label={`Barcode ${value}`} />
      ) : (
        <canvas ref={canvasRef} role="img" aria-label={`QR Code ${value}`} />
      )}
    </div>
  );
}
