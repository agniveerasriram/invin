import React, { useCallback, useEffect, useState } from 'react';
import { MapPin, Plus } from 'lucide-react';
import type { WarehouseDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

interface BinRow {
  id: number;
  warehouse_id: number;
  warehouse_name: string;
  warehouse_code: string;
  bin_code: string;
  aisle: string;
  rack: string;
  shelf: string;
  bin: string;
  capacity: number;
  stored_units: number;
  sku_count: number;
}

export function BinsPage() {
  const { can } = useAuth();
  const canManage = can('warehouses:manage');

  const [bins, setBins] = useState<BinRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseDTO[]>([]);
  const [filterWh, setFilterWh] = useState('');

  const [warehouseId, setWarehouseId] = useState('');
  const [aisle, setAisle] = useState('A1');
  const [rack, setRack] = useState('R02');
  const [shelf, setShelf] = useState('S1');
  const [bin, setBin] = useState('B05');
  const [capacity, setCapacity] = useState('500');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const qs = filterWh ? `?warehouseId=${filterWh}` : '';
      const [binRes, whRes] = await Promise.all([
        apiRequest<{ bins: BinRow[] }>(`/api/warehouses/bins${qs}`),
        apiRequest<{ warehouses: WarehouseDTO[] }>('/api/warehouses'),
      ]);
      setBins(binRes.bins);
      setWarehouses(whRes.warehouses);
      if (!warehouseId && whRes.warehouses[0]) setWarehouseId(String(whRes.warehouses[0].id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bins');
    }
  }, [filterWh, warehouseId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/warehouses/bins', {
        method: 'POST',
        body: JSON.stringify({
          warehouse_id: Number(warehouseId),
          aisle,
          rack,
          shelf,
          bin,
          capacity: Number(capacity),
        }),
      });
      setFeedback('Warehouse bin slot created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create bin');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Aisle, Rack, Shelf &amp; Bin Mapping</h1>
          <p className="page-subtitle">
            Granular coordinate mapping across warehouse zones for fast picking and put-away.
          </p>
        </div>
        <select
          aria-label="Filter bins by warehouse"
          value={filterWh}
          onChange={(e) => setFilterWh(e.target.value)}
        >
          <option value="">All Warehouses</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.code} — {w.name}
            </option>
          ))}
        </select>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <div className={canManage ? 'grid-2' : undefined}>
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Warehouse bins">
          <table>
            <thead>
              <tr>
                <th scope="col">Bin Coordinate</th>
                <th scope="col">Warehouse</th>
                <th scope="col">Aisle / Rack / Shelf / Bin</th>
                <th scope="col">Stored Units</th>
                <th scope="col">Capacity</th>
              </tr>
            </thead>
            <tbody>
              {bins.map((b) => (
                <tr key={b.id}>
                  <th scope="row" className="mono">
                    <span className="flex-row">
                      <MapPin size={14} aria-hidden="true" /> {b.bin_code}
                    </span>
                  </th>
                  <td>{b.warehouse_code} — {b.warehouse_name}</td>
                  <td className="mono">{`${b.aisle} / ${b.rack} / ${b.shelf} / ${b.bin}`}</td>
                  <td className="num">{b.stored_units} ({b.sku_count} SKUs)</td>
                  <td className="num">{b.capacity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {canManage ? (
          <form className="card" onSubmit={handleCreate}>
            <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Map New Storage Bin</h2>
            <div className="field">
              <label htmlFor="bin-wh">Warehouse</label>
              <select
                id="bin-wh"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                required
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="bin-aisle">Aisle</label>
                <input id="bin-aisle" type="text" className="mono" value={aisle} onChange={(e) => setAisle(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="bin-rack">Rack</label>
                <input id="bin-rack" type="text" className="mono" value={rack} onChange={(e) => setRack(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="bin-shelf">Shelf</label>
                <input id="bin-shelf" type="text" className="mono" value={shelf} onChange={(e) => setShelf(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="bin-slot">Bin</label>
                <input id="bin-slot" type="text" className="mono" value={bin} onChange={(e) => setBin(e.target.value)} required />
              </div>
            </div>
            <div className="field">
              <label htmlFor="bin-cap">Bin Capacity (Units)</label>
              <input id="bin-cap" type="number" min="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary">
              <Plus size={15} aria-hidden="true" /> Create Bin Slot
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
