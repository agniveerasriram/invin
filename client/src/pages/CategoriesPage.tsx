import React, { useCallback, useEffect, useState } from 'react';
import { FolderTree, Plus, Trash2 } from 'lucide-react';
import type { CategoryDTO } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

export function CategoriesPage() {
  const { can } = useAuth();
  const canManage = can('categories:manage');

  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<{ categories: CategoryDTO[] }>('/api/categories');
      setCategories(data.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load categories');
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
      await apiRequest('/api/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          parent_id: parentId ? Number(parentId) : null,
          description: description.trim() || null,
          tags: tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      });
      setName('');
      setParentId('');
      setDescription('');
      setTags('');
      setFeedback('Category created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  };

  const handleDelete = async (id: number) => {
    setError(null);
    try {
      await apiRequest(`/api/categories/${id}`, { method: 'DELETE' });
      setFeedback('Category deleted.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Product Categories &amp; Tags</h1>
          <p className="page-subtitle">Hierarchical taxonomy for catalog filtering and SKU code prefixes.</p>
        </div>
      </div>

      {error ? <div className="alert alert-danger" style={{ marginBlockEnd: '1rem' }}>{error}</div> : null}
      {feedback ? <div className="alert alert-success" style={{ marginBlockEnd: '1rem' }}>{feedback}</div> : null}

      <div className={canManage ? 'grid-2' : undefined}>
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Categories list">
          <table>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Parent</th>
                <th scope="col">Tags</th>
                <th scope="col">Active SKUs</th>
                {canManage ? <th scope="col">Action</th> : null}
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <tr key={c.id}>
                  <td>
                    <span className="flex-row">
                      <FolderTree size={15} aria-hidden="true" />
                      <strong>{c.name}</strong>
                    </span>
                    {c.description ? <div className="hint">{c.description}</div> : null}
                  </td>
                  <td>{c.parent_name || 'Top-Level'}</td>
                  <td>
                    <div className="flex-row">
                      {c.tags.map((t) => (
                        <span key={t} className="badge badge-neutral">
                          {t}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="num">{c.product_count ?? 0}</td>
                  {canManage ? (
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label={`Delete category ${c.name}`}
                        onClick={() => handleDelete(c.id)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {canManage ? (
          <form className="card" onSubmit={handleCreate}>
            <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>New Category</h2>
            <div className="field">
              <label htmlFor="cat-name">Category Name *</label>
              <input
                id="cat-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="cat-parent">Parent Category (Optional)</label>
              <select
                id="cat-parent"
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
              >
                <option value="">None (Top-Level)</option>
                {categories
                  .filter((c) => !c.parent_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="cat-tags">Tags (comma-separated)</label>
              <input
                id="cat-tags"
                type="text"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="e.g., fragile, cold-chain"
              />
            </div>
            <div className="field">
              <label htmlFor="cat-desc">Description</label>
              <textarea
                id="cat-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              <Plus size={15} aria-hidden="true" /> Create Category
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
