import React, { useEffect, useState } from 'react';
import { RefreshCw, Webhook } from 'lucide-react';
import { apiRequest, formatDateTime } from '../lib/api';

interface IntegrationItem {
  id: string;
  name: string;
  category: string;
  status: 'CONNECTED' | 'DISCONNECTED';
  lastSync: string | null;
  autoSyncInventory: boolean;
}

export function IntegrationsPage() {
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ integrations: IntegrationItem[] }>('/api/settings/integrations')
      .then((d) => setIntegrations(d.integrations))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load integrations'));
  }, []);

  const toggleConnection = async (item: IntegrationItem) => {
    setError(null);
    setFeedback(null);
    const nextStatus = item.status === 'CONNECTED' ? 'DISCONNECTED' : 'CONNECTED';
    try {
      const res = await apiRequest<{ integrations: IntegrationItem[] }>(
        `/api/settings/integrations/${item.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status: nextStatus,
            autoSyncInventory: nextStatus === 'CONNECTED',
          }),
        },
      );
      setIntegrations(res.integrations);
      setFeedback(`${item.name} is now ${nextStatus.toLowerCase()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Integration update failed');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">POS, E-Commerce &amp; ERP Integrations</h1>
          <p className="page-subtitle">
            Connect Shopify, WooCommerce, Square POS, and ERP accounting channels for live inventory sync.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <div className="kpi-grid">
        {integrations.map((intg) => (
          <div key={intg.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <div className="flex-row" style={{ justifyContent: 'space-between' }}>
              <span className="badge badge-neutral">{intg.category}</span>
              <span className={`badge ${intg.status === 'CONNECTED' ? 'badge-success' : 'badge-neutral'}`}>
                {intg.status}
              </span>
            </div>
            <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
              <Webhook size={16} aria-hidden="true" /> {intg.name}
            </h2>
            <p className="hint" style={{ margin: 0 }}>
              Last Sync: {formatDateTime(intg.lastSync)}
            </p>
            <button
              type="button"
              className={`btn ${intg.status === 'CONNECTED' ? '' : 'btn-primary'}`}
              onClick={() => toggleConnection(intg)}
              style={{ marginBlockStart: 'auto' }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {intg.status === 'CONNECTED' ? 'Disconnect Channel' : 'Connect & Enable Sync'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
