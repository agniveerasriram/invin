import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Plus } from 'lucide-react';
import type { WarehouseDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

export function WarehousesPage() {
  const { can } = useAuth();
  const canManage = can('warehouses:manage');
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [binCode, setBinCode] = useState('D1-R01-S1-B01');
  const [capacity, setCapacity] = useState('15000');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses');
      setWarehouses(data.warehouses);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load warehouses');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/warehouses', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          code: code.trim(),
          address: address.trim(),
          bin_code: binCode.trim(),
          capacity_units: Number(capacity),
        }),
      });
      setName('');
      setCode('');
      setAddress('');
      setFeedback('Warehouse location added.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create warehouse');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Warehouse Locations &amp; Capacity</h1>
          <p className="page-subtitle">
            Multi-hub spatial storage overview, utilization rates, and regional addresses.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <div className="kpi-grid">
        {warehouses.map((w) => {
          const units = w.total_units ?? 0;
          const pct = Math.min(100, Math.round((units / Math.max(1, w.capacity_units)) * 100));
          return (
            <div key={w.id} className="card">
              <div className="flex-row" style={{ justifyContent: 'space-between', marginBlockEnd: '0.5rem' }}>
                <span className="mono badge badge-info">{w.code}</span>
                <span className={`badge ${w.is_active ? 'badge-success' : 'badge-neutral'}`}>
                  {w.is_active ? 'Active' : 'Inactive'}
                </span>
              </div>
              <h2 style={{ margin: '0 0 0.25rem', fontSize: '1.15rem' }}>
                <Building2 size={16} aria-hidden="true" /> {w.name}
              </h2>
              <p className="hint" style={{ margin: '0 0 0.75rem' }}>{w.address}</p>
              <div className="flex-row" style={{ justifyContent: 'space-between', fontSize: '0.85rem' }}>
                <span>
                  <strong className="num">{units.toLocaleString()}</strong> / {w.capacity_units.toLocaleString()} units
                </span>
                <span>{w.sku_count ?? 0} SKUs • {w.bins?.length ?? 0} bins</span>
              </div>
              <progress
                value={pct}
                max={100}
                aria-label={`${w.name} capacity utilization ${pct}%`}
                style={{ inlineSize: '100%', marginBlockStart: '0.45rem' }}
              />
              <div className="hint" style={{ marginBlockStart: '0.35rem' }}>
                Primary Bin: <span className="mono">{w.bin_code}</span> ({pct}% used)
              </div>
            </div>
          );
        })}
      </div>

      {canManage ? (
        <form className="card" onSubmit={handleCreate}>
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Register New Warehouse Hub</h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="wh-name">Warehouse Name *</label>
              <input id="wh-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="wh-code">Hub Code *</label>
              <input
                id="wh-code"
                type="text"
                className="mono"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. WH-DAL"
                required
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="wh-addr">Address *</label>
              <input id="wh-addr" type="text" value={address} onChange={(e) => setAddress(e.target.value)} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="wh-bin">Default Bin Code *</label>
                <input
                  id="wh-bin"
                  type="text"
                  className="mono"
                  value={binCode}
                  onChange={(e) => setBinCode(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="wh-cap">Capacity (Units)</label>
                <input
                  id="wh-cap"
                  type="number"
                  min="100"
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  required
                />
              </div>
            </div>
          </div>
          <button type="submit" className="btn btn-primary">
            <Plus size={15} aria-hidden="true" /> Add Warehouse
          </button>
        </form>
      ) : null}
    </div>
  );
}
