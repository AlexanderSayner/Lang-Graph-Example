import React, { useRef } from 'react';
import LoginForm from './LoginForm';

/**
 * The graph list, the account footer and the actions that change something.
 *
 * <p>The session comes from the app ({@code session}), not from here: this component and
 * the chat panel and the builder all have to agree on who is signed in, and the app owns
 * that state.</p>
 *
 * <p>What a guest may do is deliberately limited: browse the catalogue, open a graph, export
 * it. What a guest may <em>not</em> do is change anything - create, edit, delete, import -
 * and those buttons are shown disabled rather than hidden, so the feature is visible and its
 * absence is explained by the title attribute instead of by a mystery.</p>
 */
export default function Sidebar({
    graphs, selected, collapsed, setCollapsed, onSelectGraph,
    copyGraphId, copiedGraph, handleDelete, realBalance,
    onUserLoggedIn, session, onOpenLlmSettings, hasPersonalKeys,
    onExportGraph, onImportGraph, onOpenUsers
}) {
    // Hidden <input type="file"> behind the Import button; a file picker cannot be styled, so
    // it lives out of the layout and is clicked programmatically.
    const importInputRef = useRef(null);

    // The session state is the app's; this component only reads it.
    const isLoggedIn = session?.isAuthenticated ?? false;
    const isChecking = session?.isChecking ?? false;
    const currentUser = session?.username || '';

    // A guest may look, but not touch: creating, importing, editing and deleting a graph all
    // change a definition that every account shares, and the server refuses them anyway.
    // The buttons stay visible and disabled - a hidden button would leave the visitor
    // wondering whether the feature exists at all.
    const editLocked = !isLoggedIn;
    const lockTitle = editLocked ? 'Sign in to edit graphs' : '';

    return (
        <div className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
            <div className="sidebar-header">
                <a href="help.html" style={{textDecoration: 'none', color: 'inherit'}}><h3>LangGraph</h3></a>
                <div className="sidebar-actions">
                    <button
                        className="new-graph-btn"
                        title={lockTitle}
                        disabled={editLocked}
                        onClick={() => { if (!editLocked) window.location.href = 'builder.html?isNew=true'; }}
                    >
                        {collapsed ? '+' : '+ New'}
                    </button>
                    {/* Import a graph from a previously exported .json file; it becomes a NEW
                        graph in the list (never an overwrite of an existing one). */}
                    <button
                        className="import-graph-btn"
                        title={editLocked ? 'Sign in to import a graph' : 'Import a graph from a .json file'}
                        disabled={editLocked}
                        onClick={() => { if (!editLocked) importInputRef.current?.click(); }}
                    >
                        {collapsed ? '⤓' : '⤓ Import'}
                    </button>
                    <input
                        ref={importInputRef}
                        type="file"
                        accept=".json,application/json"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = ''; // reset, so the same file can be picked again
                            if (file) onImportGraph?.(file);
                        }}
                    />
                    <button className="toggle-btn" onClick={() => setCollapsed(!collapsed)}>
                        {collapsed ? '»' : '«'}
                    </button>
                </div>
            </div>

            {realBalance && (
                <div className="balance-section" style={{
                    padding: '10px 15px',
                    background: realBalance.success ? 'linear-gradient(135deg, #fff3e0 0%, #ffe0b2 100%)' : 'linear-gradient(135deg, #ffebee 0%, #ffcdd2 100%)',
                    borderBottom: realBalance.success ? '1px solid #ffb74d' : '1px solid #ef9a9a',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    fontSize: '12px', fontWeight: '600', color: realBalance.success ? '#e65100' : '#b71c1c'
                }}>
                    <span className="balance-label">{realBalance.success ? '💰 Balance:' : '⚠️ Error'}</span>
                    <span className="balance-value" style={{
                        background: '#fff', padding: '2px 8px', borderRadius: '12px',
                        border: realBalance.success ? '1px solid #ffb74d' : '1px solid #ef9a9a',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                    }}>
                        {realBalance.success ? `${realBalance.balance.toFixed(2)} ${realBalance.currency}` : 'Check Key'}
                    </span>
                </div>
            )}

            <div className="graph-list">
                {graphs.map(g => (
                    <div key={g.graphId} className={`graph-item ${g.graphId === selected ? 'active' : ''}`} onClick={() => onSelectGraph(g.graphId)}>
                        <div className="graph-icon-mini"></div>
                        <div className="graph-info">
                            {/* title keeps the full name readable once .name truncates it. */}
                            <div className="name" title={g.graphName}>{g.graphName}</div>
                            <div className="meta">{g.nodeCount} Nodes</div>
                        </div>
                        <div className="graph-actions" style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                            <button className="icon-btn" title="Copy ID" onClick={(e) => { e.stopPropagation(); copyGraphId(g.graphId); }}>{copiedGraph === g.graphId ? '✅' : '📋'}</button>
                            <button className="icon-btn" title="Export as .json" onClick={(e) => { e.stopPropagation(); onExportGraph?.(g.graphId, g.graphName); }}>⬇</button>
                            <button
                                className="edit-btn"
                                title={lockTitle}
                                disabled={editLocked}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (!editLocked) window.location.href = `builder.html?graphId=${g.graphId}&graphName=${g.graphName}`;
                                }}
                            >Edit</button>
                            <button
                                className="delete-btn"
                                title={lockTitle}
                                disabled={editLocked}
                                onClick={(e) => { if (editLocked) return; handleDelete(e, g.graphId); }}
                            >✕</button>
                        </div>
                    </div>
                ))}
            </div>

            {/* 🔥 Compact Auth Footer */}
            <div className="sidebar-footer" style={{
                padding: '10px', borderTop: '1px solid #e0e0e0', background: '#f9fafb',
                fontSize: '12px', transition: 'all 0.2s ease'
            }}>
                {isChecking ? (
                    <div style={{ textAlign: 'center', color: '#999', fontSize: '11px', padding: '4px 0' }}>
                        Checking session…
                    </div>
                ) : !isLoggedIn ? (
                    /* The form is always open here - a guest has exactly one thing to do,
                       and hiding it behind another click would only add a step. */
                    <LoginForm
                        session={session}
                        compact
                        onSignedIn={() => onUserLoggedIn?.()}
                    />
                ) : (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                        <span style={{ fontWeight: '600', color: '#333', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            👤 {currentUser}
                        </span>
                        <span style={{ display: 'flex', gap: '5px' }}>
                            {/* The user directory: who else works in this deployment. */}
                            <button
                                onClick={() => onOpenUsers?.()}
                                title="Users of this deployment"
                                style={{
                                    padding: '4px 8px', fontSize: '11px', fontWeight: '600',
                                    border: '1px solid #90caf9', background: '#e3f2fd', color: '#1565c0',
                                    borderRadius: '4px', cursor: 'pointer', whiteSpace: 'nowrap',
                                }}
                            >
                                👥 Users
                            </button>
                            {/* Opens the personal key manager. The dot marks "you have at least
                                one key saved" - the account is paying for its own runs. */}
                            <button
                                onClick={() => onOpenLlmSettings?.()}
                                title="Personal AI provider keys"
                                style={{
                                    padding: '4px 8px', fontSize: '11px', fontWeight: '600',
                                    border: hasPersonalKeys ? '1px solid #81c784' : '1px solid #90caf9',
                                    background: hasPersonalKeys ? '#e8f5e9' : '#e3f2fd',
                                    color: hasPersonalKeys ? '#2e7d32' : '#1565c0',
                                    borderRadius: '4px', cursor: 'pointer', whiteSpace: 'nowrap',
                                }}
                            >
                                {hasPersonalKeys ? '🔑 Keys ●' : '🔑 Keys'}
                            </button>
                            <button
                                onClick={() => session.signOut()}
                                style={{ padding: '4px 10px', background: '#ffebee', color: '#c62828', border: '1px solid #ef9a9a', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: '600' }}
                            >
                                Sign Out
                            </button>
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
}
