import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  ExternalLink,
  Flashlight,
  Keyboard,
  Link2,
  Minus,
  Plus,
  PlusCircle,
  Search,
  Upload,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ProductDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatCurrency } from '../lib/api';

interface LookupResponse {
  found: boolean;
  code: string;
  product?: ProductDTO;
}

interface ScanIdentifyHubProps {
  onDone?: () => void;
  initialMode?: 'camera' | 'manual';
}

function playScanBeep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.09);
  } catch {
    // Ignore audio context block
  }
}

export function ScanIdentifyHub({ onDone, initialMode = 'manual' }: ScanIdentifyHubProps) {
  const { can, announce } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'camera' | 'manual'>(initialMode);
  const [manualCode, setManualCode] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [result, setResult] = useState<LookupResponse | null>(null);

  // Camera state
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraStatus, setCameraStatus] = useState<string>('Ready to initialize camera');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  // Quick stock action state
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number>(0);
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Unrecognized Code -> Assign to Existing Product
  const [allProducts, setAllProducts] = useState<ProductDTO[]>([]);
  const [bindProductId, setBindProductId] = useState<string>('');
  const [bindTargetField, setBindTargetField] = useState<'barcode' | 'sku'>('barcode');
  const [bindBusy, setBindBusy] = useState(false);

  const canAssignCodes = can('codes:assign_generate');
  const canAdjustStock = can('stock:adjust');
  const canReadCost = can('products:read_cost');

  const stopCamera = useCallback(() => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const performLookup = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return;
      setLookupLoading(true);
      setLookupError(null);
      setActionMsg(null);
      try {
        const data = await apiRequest<LookupResponse>(
          `/api/inventory/lookup?code=${encodeURIComponent(code)}`,
        );
        setResult(data);
        if (data.found && data.product) {
          const firstWh = data.product.levels?.[0]?.warehouse_id ?? 1;
          setSelectedWarehouseId(firstWh);
          announce(`Found product ${data.product.name}`);
        } else {
          announce(`Unrecognized code ${code}`);
          // Preload existing products for Manager/Admin bind dropdown
          if (canAssignCodes) {
            const list = await apiRequest<{ products: ProductDTO[] }>('/api/products');
            const sorted = [...list.products].sort((a, b) => {
              if (a.barcode === null && b.barcode !== null) return -1;
              if (a.barcode !== null && b.barcode === null) return 1;
              return a.name.localeCompare(b.name);
            });
            setAllProducts(sorted);
            const firstUnassigned = sorted.find((p) => p.barcode === null) ?? sorted[0];
            if (firstUnassigned) setBindProductId(String(firstUnassigned.id));
            setBindTargetField(/^\d{6,14}$/.test(code) ? 'barcode' : 'barcode');
          }
        }
      } catch (err) {
        setLookupError(err instanceof Error ? err.message : 'Lookup failed');
      } finally {
        setLookupLoading(false);
      }
    },
    [announce, canAssignCodes],
  );

  // Start / Stop live WebRTC camera scanner
  useEffect(() => {
    if (mode !== 'camera') {
      stopCamera();
      return;
    }

    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    async function startScanner() {
      setCameraError(null);
      setCameraStatus('Requesting rear camera access...');
      try {
        const videoDevices = await BrowserMultiFormatReader.listVideoInputDevices();
        if (cancelled) return;
        setDevices(videoDevices);

        const rearDevice =
          videoDevices.find((d) => /back|rear|environment/i.test(d.label)) ||
          videoDevices[videoDevices.length - 1];
        const chosenId = selectedDeviceId || rearDevice?.deviceId || undefined;
        if (!selectedDeviceId && chosenId) setSelectedDeviceId(chosenId);

        if (!videoRef.current) return;
        setCameraStatus('Scanning 1D barcodes & QR codes live...');

        const controls = await reader.decodeFromVideoDevice(
          chosenId,
          videoRef.current,
          (scanResult) => {
            if (scanResult && !cancelled) {
              const text = scanResult.getText();
              playScanBeep();
              setManualCode(text);
              setCameraStatus(`Detected: ${text}`);
              performLookup(text);
            }
          },
        );

        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;

        // Check torch capability
        const stream = videoRef.current.srcObject as MediaStream | null;
        const track = stream?.getVideoTracks()?.[0];
        const caps = track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean };
        setTorchSupported(Boolean(caps?.torch));
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            err instanceof Error
              ? err.message
              : 'Camera permission denied or no camera device detected.',
          );
          setCameraStatus('Camera unavailable — use image scan or Manual Mode.');
        }
      }
    }

    startScanner();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [mode, selectedDeviceId, performLookup, stopCamera]);

  const toggleTorch = async () => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks()?.[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleImageUploadScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    const reader = new BrowserMultiFormatReader();
    const url = URL.createObjectURL(file);
    try {
      const res = await reader.decodeFromImageUrl(url);
      const code = res.getText();
      playScanBeep();
      setManualCode(code);
      await performLookup(code);
    } catch {
      setCameraError('No readable 1D barcode or QR code detected in the uploaded image.');
    } finally {
      URL.revokeObjectURL(url);
      e.target.value = '';
    }
  };

  const handleQuickAdjust = async (delta: number) => {
    if (!result?.product) return;
    setAdjustBusy(true);
    setActionMsg(null);
    setLookupError(null);
    try {
      const updated = await apiRequest<{
        total_on_hand: number;
        total_reserved: number;
        total_available: number;
        levels: ProductDTO['levels'];
      }>('/api/inventory/quick-adjust', {
        method: 'POST',
        body: JSON.stringify({
          product_id: result.product.id,
          warehouse_id: selectedWarehouseId || undefined,
          delta,
          reason: `Scan & Identify quick ${delta > 0 ? `+${delta}` : delta}`,
        }),
      });
      setResult((prev) =>
        prev?.product
          ? {
              ...prev,
              product: {
                ...prev.product,
                total_on_hand: updated.total_on_hand,
                total_reserved: updated.total_reserved,
                total_available: updated.total_available,
                levels: updated.levels,
                stock_status:
                  updated.total_available <= 0
                    ? 'OUT_OF_STOCK'
                    : updated.total_available <= prev.product.reorder_point
                      ? 'LOW_STOCK'
                      : 'IN_STOCK',
              },
            }
          : prev,
      );
      setActionMsg(`Stock updated (${delta > 0 ? `+${delta}` : delta}).`);
      announce(`Stock updated to ${updated.total_on_hand} on hand.`);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Stock adjustment failed');
    } finally {
      setAdjustBusy(false);
    }
  };

  const handleBindToExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result?.code || !bindProductId) return;
    setBindBusy(true);
    setLookupError(null);
    try {
      const payload =
        bindTargetField === 'barcode' ? { barcode: result.code } : { sku: result.code };
      await apiRequest(`/api/products/${bindProductId}/assign-code`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setActionMsg(`Code "${result.code}" bound successfully.`);
      await performLookup(result.code);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Failed to bind code');
    } finally {
      setBindBusy(false);
    }
  };

  const handleCreateRedirect = (prefillAs: 'barcode' | 'sku') => {
    if (!result?.code) return;
    stopCamera();
    onDone?.();
    navigate(`/inventory/products/create?${prefillAs}=${encodeURIComponent(result.code)}`);
  };

  return (
    <div>
      {/* Mode Switcher */}
      <div className="tabs-bar" role="tablist" aria-label="Scanner input mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'camera'}
          className="tab-btn"
          onClick={() => setMode('camera')}
        >
          <span className="flex-row">
            <Camera size={16} aria-hidden="true" /> Camera Mode (1D / QR)
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'manual'}
          className="tab-btn"
          onClick={() => setMode('manual')}
        >
          <span className="flex-row">
            <Keyboard size={16} aria-hidden="true" /> Manual / USB Scanner Mode
          </span>
        </button>
      </div>

      {mode === 'camera' ? (
        <div className="card" style={{ marginBlockEnd: '1rem' }}>
          <div className="scanner-viewport">
            <video ref={videoRef} muted playsInline />
            <div className="scanner-reticle" aria-hidden="true" />
          </div>

          <div className="toolbar" style={{ marginBlockStart: '0.85rem', marginBlockEnd: 0 }}>
            <span className="badge badge-info">{cameraStatus}</span>
            {devices.length > 1 ? (
              <select
                aria-label="Select camera device"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
              >
                {devices.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            ) : null}
            {torchSupported ? (
              <button type="button" className="btn btn-sm" onClick={toggleTorch}>
                <Flashlight size={15} aria-hidden="true" />
                {torchOn ? 'Torch Off' : 'Torch On'}
              </button>
            ) : null}
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={15} aria-hidden="true" /> Scan Barcode Image
              <input
                type="file"
                accept="image/*"
                className="visually-hidden"
                onChange={handleImageUploadScan}
              />
            </label>
          </div>

          {cameraError ? (
            <div className="alert alert-warning" style={{ marginBlockStart: '0.75rem' }}>
              <AlertTriangle size={18} aria-hidden="true" />
              <span>{cameraError}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <search>
          <form
            className="card"
            style={{ marginBlockEnd: '1rem' }}
            onSubmit={(e) => {
              e.preventDefault();
              performLookup(manualCode);
            }}
          >
            <div className="field" style={{ marginBlockEnd: '0.65rem' }}>
              <label htmlFor="manual-scan-code">Enter SKU or Barcode</label>
              <span id="manual-scan-hint" className="hint">
                Type a product SKU or 1D/QR barcode, or trigger a USB/Bluetooth hardware scanner.
              </span>
              <div className="flex-row">
                <input
                  id="manual-scan-code"
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                      e.preventDefault();
                    }
                  }}
                  aria-describedby="manual-scan-hint"
                  placeholder="e.g. 8901234567890 or SKU-BAR-1001"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                  style={{ flex: '1 1 240px' }}
                />
                <button type="submit" className="btn btn-primary" disabled={lookupLoading}>
                  <Search size={16} aria-hidden="true" />
                  {lookupLoading ? 'Searching...' : 'Identify'}
                </button>
              </div>
            </div>
            <div className="flex-row" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              <span>Quick test codes:</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setManualCode('8901234567890');
                  performLookup('8901234567890');
                }}
              >
                8901234567890 (Found)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setManualCode('SKU-SEN-2002');
                  performLookup('SKU-SEN-2002');
                }}
              >
                SKU-SEN-2002 (Unassigned Barcode)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setManualCode('9998887776665');
                  performLookup('9998887776665');
                }}
              >
                9998887776665 (Unrecognized)
              </button>
            </div>
          </form>
        </search>
      )}

      {lookupError ? (
        <div className="alert alert-danger" role="alert" style={{ marginBlockEnd: '1rem' }}>
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{lookupError}</span>
        </div>
      ) : null}

      {actionMsg ? (
        <div className="alert alert-success" role="status" style={{ marginBlockEnd: '1rem' }}>
          <CheckCircle2 size={18} aria-hidden="true" />
          <span>{actionMsg}</span>
        </div>
      ) : null}

      {/* Step 2A: Found Product Summary Card */}
      {result?.found && result.product ? (
        <section className="card" aria-label="Identified product summary">
          <div className="page-header" style={{ marginBlockEnd: '0.85rem' }}>
            <div>
              <div className="flex-row" style={{ marginBlockEnd: '0.25rem' }}>
                <span className="badge badge-success">Match Found</span>
                <span className="mono badge badge-neutral">{result.product.sku}</span>
                {result.product.barcode ? (
                  <span className="mono badge badge-info">
                    <Barcode size={13} aria-hidden="true" /> {result.product.barcode}
                  </span>
                ) : (
                  <span className="badge badge-purple">Barcode Unassigned</span>
                )}
              </div>
              <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{result.product.name}</h2>
              <p className="page-subtitle">
                {result.product.category_name || 'Uncategorized'} • UOM: {result.product.unit_of_measure}
                {canReadCost ? ` • Cost: ${formatCurrency(result.product.cost_price)}` : ''} • Sell:{' '}
                {formatCurrency(result.product.selling_price)}
              </p>
            </div>

            <button
              type="button"
              className="btn"
              onClick={() => {
                stopCamera();
                onDone?.();
                navigate(`/inventory/products/${result.product!.id}`);
              }}
            >
              <ExternalLink size={15} aria-hidden="true" /> View Details
            </button>
          </div>

          <div className="kpi-grid" style={{ marginBlockEnd: '1rem' }}>
            <div className="kpi-card">
              <span className="kpi-label">On Hand</span>
              <span className="kpi-value">{result.product.total_on_hand}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Available</span>
              <span className="kpi-value">{result.product.total_available}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Status</span>
              <div>
                {result.product.stock_status === 'OUT_OF_STOCK' ? (
                  <span className="badge badge-danger">Out of Stock</span>
                ) : result.product.stock_status === 'LOW_STOCK' ? (
                  <span className="badge badge-warning">Low Stock (Reorder ≤ {result.product.reorder_point})</span>
                ) : (
                  <span className="badge badge-success">In Stock</span>
                )}
              </div>
            </div>
          </div>

          {/* Warehouse & Bin Breakdown */}
          {result.product.levels && result.product.levels.length > 0 ? (
            <div className="table-wrapper" style={{ marginBlockEnd: '1rem' }}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Warehouse</th>
                    <th scope="col">Bin Location</th>
                    <th scope="col">On Hand</th>
                    <th scope="col">Reserved</th>
                    <th scope="col">Available</th>
                  </tr>
                </thead>
                <tbody>
                  {result.product.levels.map((lv) => (
                    <tr key={lv.id}>
                      <td>
                        <strong>{lv.warehouse_name}</strong>{' '}
                        <span className="mono" style={{ color: 'var(--text-muted)' }}>
                          ({lv.warehouse_code})
                        </span>
                      </td>
                      <td className="mono">{lv.bin_code}</td>
                      <td className="num">{lv.quantity_on_hand}</td>
                      <td className="num">{lv.quantity_reserved}</td>
                      <td className="num">
                        <strong>{lv.quantity_available}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {/* Role-Permitted Quick Stock Adjustment */}
          {canAdjustStock ? (
            <div
              className="toolbar"
              style={{
                padding: '0.85rem',
                background: 'var(--bg-subtle)',
                borderRadius: 'var(--radius-sm)',
                marginBlockEnd: 0,
              }}
            >
              <label htmlFor="scan-wh-select" style={{ fontWeight: 600, fontSize: '0.88rem' }}>
                Quick Adjust Warehouse:
              </label>
              <select
                id="scan-wh-select"
                value={selectedWarehouseId}
                onChange={(e) => setSelectedWarehouseId(Number(e.target.value))}
              >
                {result.product.levels?.map((lv) => (
                  <option key={lv.warehouse_id} value={lv.warehouse_id}>
                    {lv.warehouse_name} ({lv.bin_code})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn"
                disabled={adjustBusy}
                onClick={() => handleQuickAdjust(-1)}
              >
                <Minus size={15} aria-hidden="true" /> -1 Stock
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={adjustBusy}
                onClick={() => handleQuickAdjust(1)}
              >
                <Plus size={15} aria-hidden="true" /> +1 Stock
              </button>
            </div>
          ) : (
            <p className="hint" style={{ margin: 0 }}>
              Read-only Auditor mode: stock adjustment controls are disabled.
            </p>
          )}
        </section>
      ) : null}

      {/* Step 2B: Unrecognized Code */}
      {result && !result.found ? (
        <section className="card" aria-label="Unrecognized code actions">
          <div className="flex-row" style={{ marginBlockEnd: '0.65rem' }}>
            <span className="badge badge-warning">Unrecognized Code</span>
            <span className="mono badge badge-neutral">{result.code}</span>
          </div>
          <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.15rem' }}>
            No product matches “{result.code}”
          </h2>

          {canAssignCodes ? (
            <div className="grid-2" style={{ marginBlockStart: '0.85rem' }}>
              {/* Option 1: Assign to Existing Product */}
              <form className="card" onSubmit={handleBindToExisting}>
                <h3 style={{ marginTop: 0, fontSize: '1rem' }}>
                  <Link2 size={16} aria-hidden="true" /> Assign to Existing Product
                </h3>
                <p className="hint">
                  Products missing a barcode are prioritized at the top of the list.
                </p>

                <div className="field">
                  <label htmlFor="bind-product-select">Target Product</label>
                  <select
                    id="bind-product-select"
                    value={bindProductId}
                    onChange={(e) => setBindProductId(e.target.value)}
                    required
                  >
                    {allProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.barcode === null ? '[UNASSIGNED] ' : ''}
                        {p.sku} — {p.name}
                        {p.barcode ? ` (BC: ${p.barcode})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="bind-field-select">Assign Code As</label>
                  <select
                    id="bind-field-select"
                    value={bindTargetField}
                    onChange={(e) => setBindTargetField(e.target.value as 'barcode' | 'sku')}
                  >
                    <option value="barcode">Barcode</option>
                    <option value="sku">SKU</option>
                  </select>
                </div>

                <button type="submit" className="btn btn-primary" disabled={bindBusy}>
                  <Link2 size={16} aria-hidden="true" />
                  {bindBusy ? 'Binding...' : 'Bind Code & Open Summary'}
                </button>
              </form>

              {/* Option 2: Create New Product */}
              <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                  <h3 style={{ marginTop: 0, fontSize: '1rem' }}>
                    <PlusCircle size={16} aria-hidden="true" /> Create New Product
                  </h3>
                  <p className="hint">
                    Open the Create Product form with <span className="mono">{result.code}</span>{' '}
                    automatically pre-filled.
                  </p>
                </div>
                <div className="flex-row" style={{ marginBlockStart: '1rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleCreateRedirect('barcode')}
                  >
                    <PlusCircle size={16} aria-hidden="true" /> Pre-fill as Barcode
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleCreateRedirect('sku')}
                  >
                    Pre-fill as SKU
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="alert alert-info" style={{ marginBlockStart: '0.75rem' }}>
              <AlertTriangle size={18} aria-hidden="true" />
              <span>
                This code is unregistered. Warehouse Staff and Auditors cannot register new SKUs or
                bind barcodes—please notify an Inventory Manager or Admin.
              </span>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
