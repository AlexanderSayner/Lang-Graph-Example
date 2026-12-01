import React, { useEffect, useState } from 'react';
import { fetchGraphQL, USERS_QUERY } from '../constants';

/**
 * The user directory.
 *
 * <p>Who works in this deployment: every account, by name and by the day it was created.
 * The server answers with exactly those three fields - the password hash, the LLM keys and
 * the threads stay in the database, so this window can be rendered without decrypting
 * anything.</p>
 *
 * <p>The current account is marked, so it is obvious whose row one is looking at.</p>
 *
 * @param {{ open: boolean, onClose: Function, currentUsername?: string }} props
 */
export default function UsersModal({ open, onClose, currentUsername = '' }) {
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const load = async () => {
        setLoading(true);
        setError('');
        try {
            const data = await fetchGraphQL(USERS_QUERY);
            setRows(data?.users || []);
        } catch (err) {
            setRows([]);
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (open) load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    if (!open) return null;

    return (
        <div
            style={{
                position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
            onClick={onClose}
        >
            <div
                style={{
                    background: '#fff', borderRadius: '10px', padding: '18px 20px',
                    width: 'min(520px, 92vw)', maxHeight: '85vh', overflowY: 'auto',
                    boxShadow: '0 12px 40px rgba(0,0,0,0.25)',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ margin: '0 0 4px' }}>👥 Users</h3>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <button
                            onClick={load}
                            disabled={loading}
                            title="Reload the list"
                            style={{
                                padding: '3px 8px', fontSize: '11px', cursor: 'pointer',
                                border: '1px solid #90caf9', background: '#e3f2fd',
                                color: '#1565c0', borderRadius: '4px',
                            }}
                        >
                            {loading ? 'Loading…' : 'Refresh'}
                        </button>
                        <button onClick={onClose}
                            style={{ border: 'none', background: 'none', fontSize: '16px', cursor: 'pointer' }}>
                            ✕
                        </button>
                    </div>
                </div>
                <p style={{ margin: '0 0 14px', fontSize: '12px', color: '#666', lineHeight: '1.4' }}>
                    Every account of this deployment. Names and creation dates only - never a
                    password or an API key.
                </p>
                {error && (
                    <div style={{
                        marginBottom: '12px', padding: '8px 10px', borderRadius: '6px',
                        fontSize: '12px', background: '#ffebee', color: '#c62828',
                    }}>
                        {error}
                    </div>
                )}

                {!loading && rows.length === 0 && !error && (
                    <div style={{ textAlign: 'center', color: '#999', fontSize: '12px', padding: '14px 0' }}>
                        No accounts yet.
                    </div>
                )}

                {rows.length > 0 && (
                    <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                        <thead>
                            <tr style={{ textAlign: 'left', color: '#888', borderBottom: '1px solid #eee' }}>
                                <th style={{ padding: '6px 0' }}>Username</th>
                                <th style={{ padding: '6px 0' }}>Created</th>
                                <th style={{ padding: '6px 0' }}>Id</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr key={row.userId} style={{ borderBottom: '1px solid #f3f3f3' }}>
                                    <td style={{ padding: '6px 0', fontWeight: '600' }}>
                                        {row.username}
                                        {row.username === currentUsername && (
                                            <span style={{
                                                marginLeft: '6px', padding: '1px 6px', fontSize: '10px',
                                                fontWeight: '600', borderRadius: '8px',
                                                background: '#e8f5e9', color: '#2e7d32', border: '1px solid #c8e6c9',
                                            }}>
                                                you
                                            </span>
                                        )}
                                    </td>
                                    <td style={{ padding: '6px 0', color: '#666' }}>
                                        {row.createdAt
                                            ? new Date(row.createdAt).toLocaleString()
                                            : '—'}
                                    </td>
                                    <td style={{ padding: '6px 0', color: '#999', fontFamily: 'monospace', fontSize: '10px' }}>
                                        {String(row.userId || '').slice(0, 8)}…
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}
