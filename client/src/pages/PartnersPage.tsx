import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { PartnerDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatCurrency } from '../lib/api';

interface PartnersPageProps {
  partnerType: 'SUPPLIER' | 'CUSTOMER';
}

export function PartnersPage({ partnerType }: PartnersPageProps) {
  const { can } = useAuth();
  const canManage = can('partners:manage');
  const isSupplier = partnerType === 'SUPPLIER';

  const [partners, setPartners] = useState<PartnerDTO[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [leadTime, setLeadTime] = useState('5');
  const [terms, setTerms] = useState('Net 30');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<{ partners: PartnerDTO[] }>(
        `/api/partners?type=${partnerType}`,
      );
      setPartners(data.partners);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load partners');
    }
  }, [partnerType]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/partners', {
        method: 'POST',
        body: JSON.stringify({
          type: partnerType,
          name: name.trim(),
          email: email.trim() || null,
          phone: phone.trim() || null,
          address: address.trim() || null,
          lead_time_days: Number(leadTime),
          payment_terms: terms.trim(),
        }),
      });
      setName('');
      setEmail('');
      setPhone('');
      setAddress('');
      setFeedback(`${isSupplier ? 'Supplier' : 'Customer'} added.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create partner');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{isSupplier ? 'Supplier Directory' : 'Customer Directory'}</h1>
          <p className="page-subtitle">
            {isSupplier
              ? 'Manage vendor contacts, lead times, payment terms, and procurement history.'
              : 'Manage B2B/B2C client accounts, shipping addresses, and order volume.'}
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <div className={canManage ? 'grid-2' : undefined}>
        <div className="table-wrapper responsive-stack" tabIndex={0} role="region" aria-label="Partners directory">
          <table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Contact</th>
                <th scope="col">{isSupplier ? 'Lead Time' : 'SLA'}</th>
                <th scope="col">Terms</th>
                <th scope="col">Orders</th>
                <th scope="col">Total Value</th>
              </tr>
            </thead>
            <tbody>
              {partners.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    <strong>{p.name}</strong>
                    {p.address ? <div className="hint">{p.address}</div> : null}
                  </th>
                  <td data-label="Contact">
                    <div>{p.email || '—'}</div>
                    <div className="hint">{p.phone || ''}</div>
                  </td>
                  <td data-label="Lead Time" className="num">{p.lead_time_days} days</td>
                  <td data-label="Terms">{p.payment_terms || '—'}</td>
                  <td data-label="Orders" className="num">{p.order_count ?? 0}</td>
                  <td data-label="Value" className="num">
                    <strong>{formatCurrency(p.total_order_value)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {canManage ? (
          <form className="card" onSubmit={handleCreate}>
            <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>
              Add {isSupplier ? 'Supplier' : 'Customer'}
            </h2>
            <div className="field">
              <label htmlFor="pt-name">Company Name *</label>
              <input id="pt-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="pt-email">Email</label>
                <input id="pt-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="pt-phone">Phone</label>
                <input id="pt-phone" type="text" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="pt-lead">{isSupplier ? 'Lead Time (days)' : 'Shipping SLA (days)'}</label>
                <input id="pt-lead" type="number" min="0" value={leadTime} onChange={(e) => setLeadTime(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="pt-terms">Payment Terms</label>
                <input id="pt-terms" type="text" value={terms} onChange={(e) => setTerms(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="pt-addr">Address</label>
              <input id="pt-addr" type="text" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary">
              <Plus size={15} aria-hidden="true" /> Save {isSupplier ? 'Supplier' : 'Customer'}
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
