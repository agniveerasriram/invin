import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

interface PreferencesData {
  companyName: string;
  currency: string;
  valuationMethod: 'FIFO' | 'LIFO' | 'WAC';
  defaultLowStockThreshold: number;
  autoReorderAlerts: boolean;
  taxRatePercent: number;
  unitsOfMeasure: string[];
}

export function PreferencesPage() {
  const { can, refreshSession } = useAuth();
  const canEdit = can('settings:preferences');

  const [prefs, setPrefs] = useState<PreferencesData | null>(null);
  const [uomText, setUomText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiRequest<{ preferences: PreferencesData }>('/api/settings/preferences')
      .then((d) => {
        setPrefs(d.preferences);
        setUomText((d.preferences.unitsOfMeasure || []).join(', '));
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load preferences'));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prefs) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const payload: PreferencesData = {
        ...prefs,
        unitsOfMeasure: uomText
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      };
      const res = await apiRequest<{ preferences: PreferencesData }>('/api/settings/preferences', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setPrefs(res.preferences);
      await refreshSession();
      setFeedback('System preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  if (!prefs) return <div className="card">Loading system preferences...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">System Preferences &amp; Thresholds</h1>
          <p className="page-subtitle">
            Configure units of measure, default valuation accounting method, tax rates, and low-stock triggers.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <form className="card" style={{ maxInlineSize: '680px' }} onSubmit={handleSave}>
        <div className="field">
          <label htmlFor="pref-company">Organization Name</label>
          <input
            id="pref-company"
            type="text"
            value={prefs.companyName}
            disabled={!canEdit}
            onChange={(e) => setPrefs({ ...prefs, companyName: e.target.value })}
            required
          />
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="pref-val">Default Valuation Method</label>
            <select
              id="pref-val"
              value={prefs.valuationMethod}
              disabled={!canEdit}
              onChange={(e) =>
                setPrefs({ ...prefs, valuationMethod: e.target.value as 'FIFO' | 'LIFO' | 'WAC' })
              }
            >
              <option value="WAC">Weighted Average Cost (WAC)</option>
              <option value="FIFO">First-In, First-Out (FIFO)</option>
              <option value="LIFO">Last-In, First-Out (LIFO)</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="pref-curr">Base Currency</label>
            <input
              id="pref-curr"
              type="text"
              value={prefs.currency}
              disabled={!canEdit}
              onChange={(e) => setPrefs({ ...prefs, currency: e.target.value })}
              required
            />
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="pref-threshold">Default Low-Stock Alert Threshold</label>
            <input
              id="pref-threshold"
              type="number"
              min="0"
              value={prefs.defaultLowStockThreshold}
              disabled={!canEdit}
              onChange={(e) =>
                setPrefs({ ...prefs, defaultLowStockThreshold: Number(e.target.value) })
              }
              required
            />
          </div>
          <div className="field">
            <label htmlFor="pref-tax">Default Tax Rate (%)</label>
            <input
              id="pref-tax"
              type="number"
              step="0.01"
              min="0"
              max="50"
              value={prefs.taxRatePercent}
              disabled={!canEdit}
              onChange={(e) => setPrefs({ ...prefs, taxRatePercent: Number(e.target.value) })}
              required
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="pref-uoms">Allowed Units of Measure (comma-separated)</label>
          <input
            id="pref-uoms"
            type="text"
            className="mono"
            value={uomText}
            disabled={!canEdit}
            onChange={(e) => setUomText(e.target.value)}
            required
          />
        </div>

        <div className="flex-row" style={{ marginBlockEnd: '1rem' }}>
          <input
            id="pref-alerts"
            type="checkbox"
            checked={prefs.autoReorderAlerts}
            disabled={!canEdit}
            onChange={(e) => setPrefs({ ...prefs, autoReorderAlerts: e.target.checked })}
          />
          <label htmlFor="pref-alerts">Enable automated low-stock reorder notifications</label>
        </div>

        {canEdit ? (
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Save size={15} aria-hidden="true" /> {busy ? 'Saving...' : 'Save Preferences'}
          </button>
        ) : null}
      </form>
    </div>
  );
}
