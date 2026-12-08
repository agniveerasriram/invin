import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, ShieldCheck, UserPlus } from 'lucide-react';
import { ROLE_LABELS, ROLES, type Role } from '@shared/rbac';
import type { AuthUser } from '@shared/types';
import { apiRequest, formatCurrency } from '../lib/api';

interface BillingInfo {
  plan?: string;
  seatsIncluded?: number;
  monthlyPriceUsd?: number;
  renewalDate?: string;
  status?: string;
}

export function UsersRolesPage() {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [billing, setBilling] = useState<BillingInfo>({});

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('STAFF');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [uRes, bRes] = await Promise.all([
        apiRequest<{ users: AuthUser[] }>('/api/settings/users'),
        apiRequest<{ billing: BillingInfo }>('/api/settings/billing'),
      ]);
      setUsers(uRes.users);
      setBilling(bRes.billing);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load user directory');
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
      await apiRequest('/api/settings/users', {
        method: 'POST',
        body: JSON.stringify({ email, name, password, role }),
      });
      setEmail('');
      setName('');
      setPassword('');
      setFeedback(`User ${email} created with ${ROLE_LABELS[role]} role.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'User creation failed');
    }
  };

  const handleUpdateUser = async (id: number, patch: { role?: Role; is_active?: boolean }) => {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/settings/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setFeedback('User permissions updated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'User update failed');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Users, RBAC Roles &amp; Billing</h1>
          <p className="page-subtitle">
            Admin-exclusive panel to provision accounts, assign RBAC roles, and manage workspace licensing.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      {/* Billing Summary */}
      <section className="card" style={{ marginBlockEnd: '1.25rem' }} aria-labelledby="billing-heading">
        <div className="flex-row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 id="billing-heading" style={{ margin: '0 0 0.25rem', fontSize: '1.1rem' }}>
              <CreditCard size={17} aria-hidden="true" /> Subscription &amp; Seats
            </h2>
            <p className="hint" style={{ margin: 0 }}>
              Plan: <strong>{billing.plan || 'Enterprise Multi-Warehouse'}</strong> •{' '}
              {users.filter((u) => u.is_active).length} / {billing.seatsIncluded ?? 25} active seats •
              Renews {billing.renewalDate || '2027-01-01'}
            </p>
          </div>
          <div style={{ textAlign: 'end' }}>
            <span className="badge badge-success">{billing.status || 'ACTIVE'}</span>
            <div style={{ fontWeight: 700, fontSize: '1.2rem', marginBlockStart: '0.2rem' }}>
              {formatCurrency(billing.monthlyPriceUsd ?? 499)} / mo
            </div>
          </div>
        </div>
      </section>

      <div className="grid-2">
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Users and RBAC roles">
          <table>
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Role Assignment</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <strong>{u.name}</strong>
                    <div className="mono hint">{u.email}</div>
                  </td>
                  <td>
                    <select
                      aria-label={`Role for ${u.email}`}
                      value={u.role}
                      onChange={(e) => handleUpdateUser(u.id, { role: e.target.value as Role })}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className={`btn btn-sm ${u.is_active ? 'btn-primary' : ''}`}
                      onClick={() => handleUpdateUser(u.id, { is_active: !u.is_active })}
                    >
                      {u.is_active ? 'Active' : 'Disabled'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form className="card" onSubmit={handleCreate}>
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>
            <UserPlus size={17} aria-hidden="true" /> Provision New User
          </h2>
          <div className="field">
            <label htmlFor="usr-name">Full Name</label>
            <input id="usr-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="usr-email">Work Email</label>
            <input id="usr-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="usr-pass">Initial Password (8+ chars)</label>
            <input
              id="usr-pass"
              type="password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="usr-role">Assigned Role</label>
            <select
              id="usr-role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-primary">
            <ShieldCheck size={15} aria-hidden="true" /> Create User Account
          </button>
        </form>
      </div>
    </div>
  );
}
