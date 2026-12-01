import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { getUnsyncedThreads, addLocalThread, markThreadsAsSynced } from './utils/localThreadStore';
import { useSession } from './utils/session';
import ReactFlow, { Background, Controls, applyNodeChanges, applyEdgeChanges, MarkerType } from 'reactflow';
import dagre from 'dagre';

import 'reactflow/dist/style.css'; // Import ReactFlow CSS directly!
import './styles.css';
import {
    fetchGraphQL, LIST_QUERY, VIEW_QUERY, HISTORY_QUERY,
    BALANCE_QUERY, EXECUTE_MUTATION, CANCEL_EXECUTION_MUTATION, SAVE_MUTATION,
    DELETE_MUTATION, REWIND_MUTATION, COPILOT_MUTATION,
    CLAIM_THREADS_MUTATION, LLM_CREDENTIALS_QUERY, LLM_BILLING_SETTINGS_QUERY,
    collectGraphProviders, collectGraphLlm, normalizeProviderId,
    documentSlots, documentContextFor, layoutGraph, NODE_TYPES, EXECUTION_EVENT_TYPES,
    nodeClassName, uploadDocument, exportGraphFile, importGraphFile, isAuthError
} from './constants';
import CopilotTab from './copilot';
import Sidebar from './components/Sidebar';
import ChatPanel from './components/ChatPanel';
import LlmSettings from './components/LlmSettings';
import UsersModal from './components/UsersModal';
import StateModal from './components/StateModal';
import { Toast, useToast } from './components/Toast';


// --- Main App ---
function App() {
    const [graphs, setGraphs] = useState([]);
    const [selected, setSelected] = useState(null);

    // Catalogue state, so the canvas can tell "the list is still arriving" / "the list is
    // empty" apart from "a graph is being loaded" - see the canvasPlaceholder below.
    const [graphsStatus, setGraphsStatus] = useState('loading'); // 'loading' | 'ready' | 'error'
    const [graphsError, setGraphsError] = useState(null);

    // --- Graph rendering state ---
    // status: 'idle' | 'loading' | 'ready' | 'error'.
    // `seq` is bumped on every load and becomes part of the ReactFlow key, so every graph open
    // mounts a fresh canvas whose fitView is calculated against the nodes it really shows.
    // fitMode: 'all' shows the whole graph when it is opened, 'readable' keeps at least ~45% zoom
    // after an auto layout, because a long process graph can be thousands of pixels wide and a
    // full overview would be unreadable.
    const [renderState, setRenderState] = useState({ graphId: null, seq: 0, status: 'idle', error: null, fitMode: 'all' });
    const loadSeqRef = useRef(0);            // guards against out-of-order GraphQL answers
    const viewportsRef = useRef(new Map());  // graphId -> { x, y, zoom } of the last view the user left
    const [collapsed, setCollapsed] = useState(false);
    const [aligning, setAligning] = useState(false); // "Auto Layout" request in flight
    const [layoutDir, setLayoutDir] = useState('TB'); // 'TB' top->bottom, 'LR' left->right
    const { toast, showToast, dismissToast } = useToast();

    // --- The session ------------------------------------------------------------------
    // One hook owns the whole "who is calling?" question, because the chat, the editor and
    // the sidebar must never disagree about it. It also decides what this tab may do: the
    // chat and the editor are closed to a guest, and the personal keys exist only for a
    // signed-in account.
    const session = useSession();
    const isLoggedIn = session.isAuthenticated;

    // The chat and the editor are closed to a guest. The server refuses those calls with
    // UNAUTHENTICATED, but the UI says it first: a toast next to a working screen beats an
    // error message after a request that was never going to succeed.
    //
    // Declared here, right below the toast it uses, so that every handler below - including
    // the ones defined further up - can use it.
    const requireAccount = useCallback((what) => {
        if (isLoggedIn) return true;
        showToast(`Sign in to ${what}.`, 'error', 4000);
        return false;
    }, [isLoggedIn, showToast]);

    const [nodes, setNodes] = useState([]);
    const onNodesChange = useCallback(
        (changes) => setNodes((nds) => applyNodeChanges(changes, nds)),
        []
    );
    const [edges, setEdges] = useState([]);
    const onEdgesChange = useCallback(
        (changes) => setEdges((eds) => applyEdgeChanges(changes, eds)),
        []
    );

    const [messages, setMessages] = useState([]);
    const [input, setInput] = useState("");
    const [threadId, setThreadId] = useState(Date.now().toString());
    const [loading, setLoading] = useState(false);
    // The documents this run will carry, one per slot the loaded graph declares (a slot is a
    // DOCUMENT node's context key, see documentSlots in constants.js). All three are keyed by
    // that ref key: `attachments` holds the server's reference once the upload lands,
    // `attachmentUploading` and `attachmentError` describe the request itself, so a refused
    // file is shown rather than silently dropped.
    const [attachments, setAttachments] = useState({});
    const [attachmentUploading, setAttachmentUploading] = useState({});
    const [attachmentError, setAttachmentError] = useState({});
    // The slots of the LOADED graph, captured from the same raw view that carries each node's
    // metadata - not derived from the React Flow projection, which throws the metadata away.
    const [documentSlotList, setDocumentSlotList] = useState([]);
    const chatEndRef = useRef(null);
    // AbortController of the in-flight ExecuteGraph request, so the Cancel button can stop it.
    const abortControllerRef = useRef(null);

    const [activeTab, setActiveTab] = useState('chat');
    const [historyItems, setHistoryItems] = useState([]);

    const [modalViewMode, setModalViewMode] = useState('diff'); // 'diff' | 'full'

    const [graphStatus, setGraphStatus] = useState('idle'); // Values: 'idle' | 'running' | 'waiting' | 'finished'

    // --- Personal LLM keys -----------------------------------------------------------
    // The browser never sees a key (it is encrypted server-side on save and only a masked
    // hint comes back); it only needs to know WHICH providers the account holds a key for,
    // so a run that is about to bill the shared service key can say so before it happens.
    const [savedKeyProviders, setSavedKeyProviders] = useState([]);
    const [graphProviders, setGraphProviders] = useState([]);
    // What the graph itself declares as its LLM (graph config + per-node overrides), kept in
    // step with `graphProviders` so the canvas badge can never describe a previous graph.
    const [graphLlm, setGraphLlm] = useState({ provider: '', model: '', nodeOverrides: [] });
    const [showLlmSettings, setShowLlmSettings] = useState(false);
    // The user directory: who else works in this deployment.
    const [showUsers, setShowUsers] = useState(false);

    // A refusal because the session expired is not a failed run - it is a sign-in prompt.
    // The chat shows the form again, so the visitor only has to sign in and try again.
    const handleAuthFailure = useCallback(async (err) => {
        await session.handleAuthFailure();
        showToast('Your session has expired. Please sign in again.', 'error', 6000);
    }, [session, showToast]);

    const loadSavedKeys = async () => {
        try {
            const data = await fetchGraphQL(LLM_CREDENTIALS_QUERY);
            setSavedKeyProviders((data?.llmCredentials || []).map(c => c.provider));
        } catch (err) {
            // Anonymous, feature disabled, or a transient failure: an empty list just means
            // "no personal keys", which is the pre-migration behaviour.
            setSavedKeyProviders([]);
        }
    };

    // Loaded only once the session is known: for an anonymous visitor the query is refused,
    // which would write an AccessDenied stack trace to the server log on every page load.
    // Signing out clears the list, so one account's provider names are never shown - even
    // briefly - to the next visitor of this tab.
    useEffect(() => {
        if (isLoggedIn) loadSavedKeys();
        else setSavedKeyProviders([]);
    }, [isLoggedIn]);

    // Providers this graph explicitly asks for; only meaningful once we know the account's keys.
    const missingKeyProviders = graphProviders.filter(p => !savedKeyProviders.includes(p));

    // Whether the LOADED graph contains a DOCUMENT node - the only thing that reads an
    // attached file (the engine's _process_document). Without one a run carries the
    // reference and nothing consumes it, so the chat panel can say so before the run
    // instead of leaving the model to explain that it cannot read the file.
    //
    // Two things this must get right:
    // - The node type lives at `data.nodeType` (see the mapping below in loadGraph), NOT
    //   `data.type` - that field name is the builder's own convention (builder.jsx builds
    //   its nodes with `data.type`); the viewer has never written it. Reading `data.type`
    //   here was always `undefined`, so this check answered "no" for every ready graph
    //   and the banner showed even on a graph that had a DOCUMENT node.
    // - Until the graph is actually 'ready' the answer is UNKNOWN, not "no". ChatPanel's
    //   own default is `true` (unknown => stay silent); because we always pass the prop
    //   explicitly, `false` for 'idle'/'loading'/'error' would read as "this graph has no
    //   DOCUMENT node" and flash the banner while a graph was still loading.
    //
    // Derived from the attachment slots rather than by scanning the canvas nodes: they are
    // built from the same view, and `declared` is exactly this question ("did the graph
    // declare a node that reads a document?"), so the two can never disagree.
    const graphHasDocumentNode =
        renderState.status !== 'ready' || documentSlotList.some(slot => slot.declared);

    // How a run with no personal key resolves, and what a graph that selects no provider of
    // its own runs on: `serviceKeyForbidden` (policy refuses it), `serviceKeyEnabled` (the
    // engine's kill switch - false means no path may read the shared key) and
    // `defaultProvider` (the engine's LLM_PROVIDER, named so the hint can say it out loud).
    // Read once, without a session - deployment facts, not user data.
    const [billingSettings, setBillingSettings] = useState({
        policy: 'FALLBACK',
        personalKeysEnabled: true,
        serviceKeyForbidden: false,
        defaultProvider: '',
        // The model that same default provider resolves to (empty until the engine answers,
        // and staying empty when it cannot be reached - never a guess). It is what the canvas
        // badge shows for a graph that pins no model of its own.
        defaultModel: '',
        serviceKeyEnabled: true,
    });
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const data = await fetchGraphQL(LLM_BILLING_SETTINGS_QUERY);
                if (alive && data?.llmBillingSettings) {
                    setBillingSettings(prev => ({ ...prev, ...data.llmBillingSettings }));
                }
            } catch {
                // Unknown backend (older version / no proxy): keep the FALLBACK defaults,
                // which are also the deployment defaults.
            }
        })();
        return () => { alive = false; };
    }, []);

    // --- Copilot State ---
    const [copilotMessages, setCopilotMessages] = useState([]);
    const [copilotInput, setCopilotInput] = useState("");
    const [copilotLoading, setCopilotLoading] = useState(false);
    // Copilot LLM selection. A per-request override of the service COPILOT_* / LLM_* default,
    // remembered in this browser so the choice survives reloads. It is deliberately NOT
    // graph-scoped: the copilot is a UI-wide assistant, so the chosen model follows you across
    // every graph instead of being stored in each graph's definition.
    const [copilotLLM, setCopilotLLM] = useState(() => {
        try {
            const stored = JSON.parse(localStorage.getItem('copilotLLM') || '{}');
            return { provider: stored.provider || '', model: stored.model || '' };
        } catch {
            return { provider: '', model: '' };
        }
    });
    useEffect(() => {
        localStorage.setItem('copilotLLM', JSON.stringify(copilotLLM));
    }, [copilotLLM]);

    const [selectedNodeId, setSelectedNodeId] = useState(null);
    const [selectedEdge, setSelectedEdge] = useState(null);

    // Map for NodeID -> Friendly Name
    const [nodeLabels, setNodeLabels] = useState({});

    // Copy States
    const [copiedThread, setCopiedThread] = useState(false);
    const [copiedGraph, setCopiedGraph] = useState(null);

    // Modal State
    const [modalData, setModalData] = useState(null);

    // Visual Path Tracing State
    const [activeNodeIds, setActiveNodeIds] = useState(new Set());
    // Track which node we rewound from (for purple highlighting)
    const [rewindOriginNodeId, setRewindOriginNodeId] = useState(null);

    // --- Custom Resizer State ---
    const [panelHeight, setPanelHeight] = useState(300);
    const panelRef = useRef(null);
    const isResizing = useRef(false);

    // Economy State
    const [realBalance, setRealBalance] = useState(null);

    // Resizer Handlers
    const stopResizing = useCallback((e) => {
        if (!isResizing.current) return;

        // Calculate new height based on mouse position relative to window bottom
        const newHeight = window.innerHeight - e.clientY;

        // Clamp height between min and max
        if (newHeight >= 150 && newHeight <= 800) {
            setPanelHeight(newHeight);
        } else if (newHeight < 150) {
            setPanelHeight(150);
        } else {
            setPanelHeight(800);
        }

        // Cleanup
        if (e.type === 'mouseup') {
            isResizing.current = false;
            document.removeEventListener('mousemove', stopResizing);
            document.removeEventListener('mouseup', stopResizing);
        }
    }, []);

    const startResizing = useCallback((e) => {
        e.preventDefault();
        isResizing.current = true;
        document.addEventListener('mousemove', stopResizing);
        document.addEventListener('mouseup', stopResizing);
    }, []);

    // Load Graph List. The catalogue state is tracked explicitly because the canvas
    // placeholder distinguishes "the list is still arriving" (or failed to arrive) from
    // "a graph is being loaded" - see the canvasPlaceholder state machine below.
    const loadGraphList = useCallback((silent = false) => {
        // A silent refresh (after an import) leaves the current canvas and list alone until the
        // answer lands, instead of blanking both and flashing "Loading graphs..." over a graph
        // the user is looking at.
        if (!silent) {
            setGraphsStatus('loading');
            setGraphsError(null);
        }
        fetchGraphQL(LIST_QUERY)
            .then(d => {
                setGraphs(d.listGraphs.graphs);
                setGraphsStatus('ready');
            })
            .catch(err => {
                console.error("❌ Failed to load the graph list:", err);
                setGraphsError(err.message);
                setGraphsStatus('error');
            });
    }, []);

    useEffect(() => { loadGraphList(); }, [loadGraphList]);

    // Scroll chat to bottom
    useEffect(() => {
        if (activeTab === 'chat' || activeTab === 'copilot') {
            chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
        }
    }, [messages, copilotMessages, copilotLoading, activeTab]);

    const loadHistory = useCallback(async () => {
        try {
            const data = await fetchGraphQL(HISTORY_QUERY, {
                graphId: selected,
                threadId
            });

            if (data.getExecutionHistory.success) {
                // Backend now returns history items with optional 'diff' field
                setHistoryItems(data.getExecutionHistory.history);

                // Visual Path Tracing: Calculate Active Nodes
                const executedIds = new Set(
                    data.getExecutionHistory.history
                        .map(h => h.nodeId)
                        .filter(id => id && !id.startsWith("Pending"))
                );
                setActiveNodeIds(executedIds);

            } else {
                console.error("History error:", data.getExecutionHistory.errorMessage);
                setHistoryItems([]);
                setActiveNodeIds(new Set());
            }
        } catch (err) {
            console.error("Failed to load history:", err);
            setHistoryItems([]);
            setActiveNodeIds(new Set());
        }
    }, [selected, threadId]);

    // Load History
    useEffect(() => {
        if (activeTab === 'history' && selected && threadId) loadHistory();
    }, [activeTab, selected, threadId, loadHistory]);

    const handleUserLoggedIn = async () => {
        const unsynced = getUnsyncedThreads();
        if (unsynced.length === 0) {
            console.log("No unsynced threads. Nothing to do.");
            return;
        }

        try {
            const data = await fetchGraphQL(CLAIM_THREADS_MUTATION, {
                threads: unsynced.map(t => ({
                    threadId: t.threadId,
                    graphId: t.graphId,
                    title: t.title
                }))
            });

            if (data.claimLocalThreads.success) {
                console.log(`✅ Successfully synced ${data.claimLocalThreads.syncedCount} threads!`);
                markThreadsAsSynced(unsynced.map(t => t.threadId));
            } else {
                console.error("❌ Sync failed:", data.claimLocalThreads.message);
            }
        } catch (err) {
            console.error("❌ Network error during thread sync:", err);
        }
    };

    // Loads a graph into the canvas. The sequence number makes sure an older GraphQL answer can
    // never overwrite a newer one, and the canvas is cleared up front - otherwise the remounting
    // ReactFlow would still hold the previous graph and fit the viewport to the wrong nodes.
    const loadGraph = useCallback((id) => {
        if (!id) return;
        const seq = ++loadSeqRef.current;

        setGraphStatus('idle');

        setActiveNodeIds(new Set());
        setRewindOriginNodeId(null);
        setSelectedNodeId(null);
        setSelectedEdge(null);
        setNodes([]);
        setEdges([]);
        // Cleared before the fetch: otherwise a failed load (or a fast switch) would keep
        // showing the PREVIOUS graph's providers in the "no personal key" banner.
        setGraphProviders([]);
        setGraphLlm({ provider: '', model: '', nodeOverrides: [] });
        setDocumentSlotList([]);
        // A file is attached for a specific graph's slots; carrying one across a switch would
        // send it to a graph that may not read it at all. Cleared with everything else above.
        setAttachments({});
        setAttachmentUploading({});
        setAttachmentError({});
        setRenderState({ graphId: id, seq, status: 'loading', error: null, fitMode: 'all' });

        fetchGraphQL(VIEW_QUERY, { graphId: id })
            .then(d => {
                if (seq !== loadSeqRef.current) return; // a newer graph was opened in the meantime
                if (!d || !d.getGraphView) {
                    console.error("❌ Failed to load graph view. Backend returned:", d);
                    setRenderState({ graphId: id, seq, status: 'error', error: 'Backend returned no graph view', fitMode: 'all' });
                    return;
                }

                const view = d.getGraphView;

                // Which providers this graph will ask for (node metadata > graph config),
                // captured here because the raw view - not the React Flow projection - is
                // what carries `config` and each node's `metadata`.
                setGraphProviders(collectGraphProviders(view));
                setGraphLlm(collectGraphLlm(view));
                // The attachment slots this graph declares - one per DOCUMENT node key, which
                // is how the graph says "this file is the timesheet, that one is the report".
                setDocumentSlotList(documentSlots(view));
                // Create Label Map
                const labels = {};
                view.nodes.forEach(n => { if(n.metadata?.label) labels[n.nodeId] = n.metadata.label; });
                setNodeLabels(labels);

                // Map Backend Nodes to React Flow Nodes
                const rN = view.nodes.map(n => {
                    const hasPos = n.position && (n.position.x !== 0 || n.position.y !== 0);
                    const prompt = n.metadata?.system_prompt || "";
                    const subgraphId = n.metadata?.subgraph_id;
                    const label = n.metadata?.label;
                    const httpUrl = n.metadata?.url || "";
                    const subgraphName = graphs.find(g => g.graphId === subgraphId)?.graphName || "Unknown Graph";

                    // Raw text of the node body - used by estimateNodeSize() for the automatic layout.
                    const bodyText = n.nodeType === NODE_TYPES.GRAPH
                        ? `Subgraph: ${subgraphName}`
                        : n.nodeType === NODE_TYPES.HTTP_REQUEST
                            ? `HTTP: ${n.metadata?.method || 'GET'} ${httpUrl}`
                            : prompt;

                    return {
                        id: n.nodeId,
                        className: nodeClassName(n.nodeType),
                        data: {
                            label: (
                                <div>
                                    <div className="node-header">
                                        <span>{label || n.nodeId}</span>
                                        <span className="node-type-badge">{n.nodeType}</span>
                                    </div>
                                    <div className="node-body">
                                        {n.nodeType === NODE_TYPES.GRAPH ? (
                                            <div>
                                                <div style={{marginBottom: '5px'}}><strong>Subgraph:</strong><br/>{subgraphName}</div>
                                                <div className="subgraph-link" onClick={(e) => { e.stopPropagation(); if(subgraphId) loadGraph(subgraphId); }}>View Subgraph &rarr;</div>
                                            </div>
                                        ) : n.nodeType === NODE_TYPES.HTTP_REQUEST ? (
                                            <div>
                                                <strong>HTTP:</strong> {n.metadata?.method || 'GET'}<br/>
                                                <span className="node-http-request-url">{httpUrl}</span>
                                            </div>
                                        ) : (
                                            <div className="node-prompt">{prompt}</div>
                                        )}
                                    </div>
                                </div>
                            ),
                            nodeType: n.nodeType,
                            titleText: label || n.nodeId,
                            bodyText,
                            promptText: prompt
                        },
                        position: hasPos ? n.position : { x: 0, y: 0 }
                    };
                });

                const rE = view.edges.map((e, i) => ({
                    id: `e${i}`, source: e.source, target: e.target,
                    label: e.condition,
                    animated: true,
                    markerEnd: { type: MarkerType.ArrowClosed }
                }));

                const needsLayout = rN.every(n => n.position.x === 0 && n.position.y === 0);

                console.log(`✅ Loaded ${rN.length} nodes, ${rE.length} edges. Needs layout:`, needsLayout);
                setNodes(needsLayout ? layoutGraph(rN, rE) : rN);
                setEdges(rE);
                setRenderState({ graphId: id, seq, status: 'ready', error: null, fitMode: 'all' });
            })
            .catch(err => {
                if (seq !== loadSeqRef.current) return;
                console.error("❌ Network or GraphQL error loading graph:", err);
                setRenderState({ graphId: id, seq, status: 'error', error: err.message, fitMode: 'all' });
            });
    }, [graphs]);

    // The sidebar selection and the canvas are always in sync: clicking a graph always (re)loads
    // it, which is what makes returning from a subgraph to its parent work.
    const handleSelectGraph = (id) => {
        setSelected(id);
        loadGraph(id);
    };

    // --- Export / Import ---
    // Download a graph of the list as a .json file. The read is getGraphView, so it works for
    // any graph in the catalogue without disturbing the canvas.
    const handleExportGraph = async (graphId, graphName) => {
        try {
            const { filename } = await exportGraphFile(graphId);
            showToast(`Exported ${graphName || graphId} as ${filename}`, 'success');
        } catch (err) {
            console.error("❌ Export failed:", err);
            showToast("Export failed: " + err.message, "error", 6000);
        }
    };

    // Create a graph from a downloaded file. importGraphFile mints a fresh graph id, so the
    // result is always a NEW graph and an import can never overwrite the one the file came from.
    const handleImportGraph = async (file) => {
        if (!requireAccount('import a graph')) return;
        try {
            const { graphId, graphName, nodeCount } = await importGraphFile(file);
            await loadGraphList(true);   // silent: no list flash just before the new graph opens
            handleSelectGraph(graphId);
            showToast(`Imported "${graphName}" with ${nodeCount} node(s)`, 'success');
        } catch (err) {
            console.error("❌ Import failed:", err);
            showToast("Import failed: " + err.message, "error", 6000);
        }
    };

    // The canvas is mounted only once its nodes are ready, so fitView measures the graph that is
    // really displayed. A remembered viewport is restored instead of fitting again.
    const canvasGraphId = renderState.status === 'ready' ? renderState.graphId : null;
    const canvasKey = canvasGraphId ? `${canvasGraphId}#${renderState.seq}` : null;
    const storedViewport = canvasGraphId ? viewportsRef.current.get(canvasGraphId) : null;
    const fitViewOptions = renderState.fitMode === 'readable'
        ? { padding: 0.2, duration: 250, maxZoom: 1, minZoom: 0.45 }
        : { padding: 0.2, duration: 250, maxZoom: 1 };

    // Placeholder shown while no graph is mounted. 'idle' must NOT read as "loading": a visitor
    // who has not picked a graph (or has none) is not waiting for anything.
    const canvasPlaceholder = renderState.status === 'error'   ? 'error'
        : renderState.status === 'loading'                     ? 'loading-graph'
        : graphsStatus === 'loading'                           ? 'loading-list'
        : graphsStatus === 'error'                             ? 'list-error'
        : graphs.length === 0                                  ? 'empty'
        :                                                        'none-selected';

    // --- The canvas badge: which LLM a run of THIS graph will use --------------------
    // The engine's own precedence is applied here (resolve_llm_config in
    // python-langgraph-service/app/clients/llm.py): the graph's llm_provider / llm_model when
    // it declares them, otherwise the engine's default provider and the model that provider
    // resolves to (`defaultModel`, i.e. LLM_MODEL / <PROVIDER>_MODEL / the preset).
    //
    // The one subtlety: that default model belongs to the engine's default provider. A graph
    // that pins a DIFFERENT provider inherits that provider's own default model instead, and
    // the browser has no way to name it - so it says "Provider default" rather than printing
    // a model name belonging to an unrelated provider (e.g. a Groq node showing "yandexgpt").
    const engineDefaultProvider = normalizeProviderId(billingSettings.defaultProvider);
    const followsEngineModel = !graphLlm.provider
        || !engineDefaultProvider
        || graphLlm.provider === engineDefaultProvider;
    const llmBadgeModel = graphLlm.model
        || (followsEngineModel ? billingSettings.defaultModel : '')
        || '';
    const llmBadgeProvider = graphLlm.provider || billingSettings.defaultProvider;

    // Everything the chip can not fit, spelled out: what is pinned where, where the model
    // came from, and which nodes depart from it.
    const llmBadgeTooltip = [
        graphLlm.model
            ? `Model: ${graphLlm.model} (pinned in this graph's settings).`
            : llmBadgeModel
                ? `Model: ${llmBadgeModel} - this graph pins no model, so it runs on the engine's default.`
                : `Model: not pinned - the selected provider falls back to its own default model.`,
        graphLlm.provider
            ? `Provider: ${graphLlm.provider} (pinned in this graph's settings).`
            : billingSettings.defaultProvider
                ? `Provider: ${billingSettings.defaultProvider} - this graph pins none, so the engine's default is used.`
                : `Provider: the server default (the engine did not report which one).`,
        ...graphLlm.nodeOverrides.map(node =>
            `${node.nodeId}: ${[node.provider, node.model].filter(Boolean).join(' / ')} (overrides the graph default).`),
    ].join('\n');

    // Re-apply node and edge styles when selection or execution state changes
    useEffect(() => {
        if (!nodes.length) return;

        // 1. Update Nodes
        setNodes(nds => nds.map(n => {
            const wasExecuted = activeNodeIds.has(n.id);
            const isRewindOrigin = (rewindOriginNodeId && n.id === rewindOriginNodeId);
            const isSelected = (selectedNodeId && n.id === selectedNodeId);

            // Safely extract base class (strips any old highlights including the new blue one)
            const baseClass = (n.className || '')
                .replace(/node-active-path|node-rewind-origin|node-selected/g, '')
                .trim() || 'node-action';

            let highlightClass = '';

            // Priority: Selected (Blue) > Rewind Origin (Purple) > Executed (Green)
            if (isSelected) {
                highlightClass = 'node-selected';
            } else if (wasExecuted || isRewindOrigin) {
                highlightClass = isRewindOrigin ? 'node-rewind-origin' : 'node-active-path';
            }

            const newClass = `${baseClass} ${highlightClass}`.trim();
            return n.className !== newClass ? { ...n, className: newClass } : n;
        }));

        // 2. Update Edges
        setEdges(eds => eds.map(e => {
            const isActive = activeNodeIds.has(e.source) && activeNodeIds.has(e.target);
            const isFromRewindOrigin = (rewindOriginNodeId && e.source === rewindOriginNodeId);

            // Check if this specific edge is selected
            const isSelected = selectedEdge &&
                               e.source === selectedEdge.source &&
                               e.target === selectedEdge.target;

            let strokeColor = '#b1b1b7';
            let strokeWidth = 1;
            let markerColor = '#b1b1b7';

            if (isActive) {
                strokeColor = isFromRewindOrigin ? '#9c27b0' : '#4caf50';
                strokeWidth = 2;
                markerColor = strokeColor;
            }

            // Override marker color if the edge is selected
            if (isSelected) {
                markerColor = '#2196f3'; // Material Blue
            }

            const newStyle = { stroke: strokeColor, strokeWidth: strokeWidth };
            const newMarker = { ...e.markerEnd, color: markerColor };

            // Apply custom class for selection
            const newClassName = isSelected ? 'edge-selected' : '';

            // Return updated edge if ANYTHING changed (style, marker, or className)
            if (e.style?.stroke !== newStyle.stroke ||
                e.markerEnd?.color !== newMarker.color ||
                e.className !== newClassName) {
                return {
                    ...e,
                    style: newStyle,
                    markerEnd: newMarker,
                    className: newClassName
                };
            }
            return e;
        }));

    }, [activeNodeIds, rewindOriginNodeId, selectedNodeId, selectedEdge]);

    // The operator's balance is the operator's money, and the server refuses an anonymous
    // caller - so it is only asked for when somebody is signed in. Asking anyway would put
    // an AccessDenied line in the server log on every guest's page load.
    useEffect(() => {
        if (!isLoggedIn) {
            setRealBalance(null);
            return;
        }
        let alive = true;
        fetchGraphQL(BALANCE_QUERY)
            .then(d => {
                if (!alive) return;
                if (d.getYandexBalance.success) {
                    setRealBalance(d.getYandexBalance);
                } else {
                    console.warn("Yandex balance fetch failed:", d.getYandexBalance.errorMessage);
                }
            })
            .catch(err => {
                if (alive) console.error("Failed to fetch balance:", err.message);
            });
        return () => { alive = false; };
    }, [isLoggedIn]);

    // Signing out empties the tab. A conversation, an attachment and the key list belong to
    // the account that owned them: leaving them on screen would show the next visitor of
    // this tab somebody else's work.
    const wasLoggedInRef = useRef(false);
    useEffect(() => {
        if (wasLoggedInRef.current && !isLoggedIn) {
            setMessages([]);
            setHistoryItems([]);
            setCopilotMessages([]);
            setActiveNodeIds(new Set());
            setAttachments({});
            setAttachmentUploading({});
            setAttachmentError({});
            setSavedKeyProviders([]);
            setGraphProviders([]);
            setGraphLlm({ provider: '', model: '', nodeOverrides: [] });
            setModalData(null);
            setRealBalance(null);
        }
        wasLoggedInRef.current = isLoggedIn;
    }, [isLoggedIn]);

    useEffect(() => {
        const timer = setTimeout(() => {
            window.dispatchEvent(new Event('resize'));
        }, 350);

        return () => clearTimeout(timer);
    }, [collapsed]);

    // --- Attachments -------------------------------------------------------------------
    //
    // The file is uploaded the moment it is chosen, not when the run starts: the user gets
    // an immediate "too large / wrong type" answer instead of discovering it after writing
    // their message, and the run itself then travels as ordinary context. One upload per
    // SLOT, because that is how a graph says which file is which - a graph that reads two
    // files asks for two, and each lands under its own context key.
    const handlePickAttachment = async (refKey, event) => {
        const file = event.target.files && event.target.files[0];
        // Reset the picker so choosing the SAME file twice still fires a change event.
        event.target.value = '';
        if (!file) return;
        if (!requireAccount('attach a file')) return;

        setAttachments(prev => ({ ...prev, [refKey]: null }));
        setAttachmentError(prev => ({ ...prev, [refKey]: null }));
        setAttachmentUploading(prev => ({ ...prev, [refKey]: true }));
        try {
            const result = await uploadDocument(file, threadId);
            setAttachments(prev => ({ ...prev, [refKey]: result }));
        } catch (err) {
            setAttachmentError(prev => ({ ...prev, [refKey]: err.message || 'The upload failed.' }));
        } finally {
            setAttachmentUploading(prev => ({ ...prev, [refKey]: false }));
        }
    };

    const handleClearAttachment = (refKey) => {
        setAttachments(prev => {
            const next = { ...prev };
            delete next[refKey];
            return next;
        });
        setAttachmentError(prev => {
            const next = { ...prev };
            delete next[refKey];
            return next;
        });
    };

    const handleExecute = async () => {
        if (!input.trim() || !selected) return;
        if (!requireAccount('use the chat')) return;

        addLocalThread(threadId, selected, `Chat on ${selected.slice(0, 8)}...`);

        const userText = input;
        setMessages(prev => [...prev, { type: 'user', text: userText }]);
        setInput("");
        setLoading(true);

        // AbortController for this run, so the Cancel button can tear the request down and
        // free the connection while the server-side cancel RPC stops the actual work.
        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
            // Every attachment travels as run context, one entry per slot the graph declares,
            // which is the only channel the engine's DOCUMENT nodes read. Each is quoted on
            // the NEXT run and cleared after a successful one, so a follow-up message does not
            // silently re-attach the same files.
            const runContext = documentContextFor(documentSlotList, attachments);
            const data = await fetchGraphQL(EXECUTE_MUTATION, {
                input: { graphId: selected, threadId: threadId, input: userText, context: runContext }
            }, { signal: controller.signal });

            // A newer run started (or a cancel cleared this one) while we were waiting.
            if (abortControllerRef.current !== controller) return;

            const result = data.executeGraph;
            let outputText = "Graph executed successfully.";
            let errorText = null;
            let eventType = null;

            if (Array.isArray(result)) {
                const lastEvent = result[result.length - 1] || {};
                outputText = lastEvent.state?.output || lastEvent.output || outputText;
                errorText = lastEvent.errorMessage;
                eventType = lastEvent.eventType;
            } else if (result) {
                if (result.state && result.state.output) outputText = result.state.output;
                else if (result.output) outputText = result.output;
                errorText = result.errorMessage;
                eventType = result.eventType;
            }

            if (eventType === EXECUTION_EVENT_TYPES.CANCELLED) {
                // The server honoured a cancel and stopped the run early. The graph is
                // resumable from its last completed node.
                setMessages(prev => [...prev, { type: 'system', text: 'Execution cancelled. The graph can be resumed by sending another message.' }]);
                setGraphStatus('idle');
            } else if (errorText) {
                setMessages(prev => [...prev, { type: 'error', text: errorText }]);
            } else {
                // llmBilling says who paid for this run: "user" (a personal key), "service"
                // (the shared key) or "mixed". Recorded on the message so the chat can say so.
                setMessages(prev => [...prev, {
                    type: 'bot',
                    text: outputText,
                    tokens: result.totalTokens || -1,
                    llmBilling: result.llmBilling || ''
                }]);
            }

            if (eventType === EXECUTION_EVENT_TYPES.END) {
                setGraphStatus('finished');
                if (rewindOriginNodeId) {
                    setRewindOriginNodeId(null);
                }
                // The attachments were consumed by this run. Leaving them set would silently
                // re-attach the same files to the next message, which is a surprise at best.
                setAttachments({});
            } else if (eventType === EXECUTION_EVENT_TYPES.WAITING_FOR_INPUT) {
                setGraphStatus('waiting');
            } else if (eventType === EXECUTION_EVENT_TYPES.START || eventType === EXECUTION_EVENT_TYPES.NODE_END) {
                setGraphStatus('running');
            }

            // Refresh history to update tracing
            await loadHistory();

        } catch (err) {
            if (err && err.name === 'AbortError') {
                // User pressed Cancel; handleCancel already updated the chat/status, so just
                // leave this request's cleanup to the finally block below.
                return;
            }
            if (isAuthError(err)) {
                // The session expired under the user: close the chat and ask again.
                await handleAuthFailure(err);
                return;
            }
            setMessages(prev => [...prev, { type: 'error', text: "Error: " + err.message }]);
            setGraphStatus('idle');
        } finally {
            if (abortControllerRef.current === controller) {
                abortControllerRef.current = null;
            }
            setLoading(false);
        }
    };

    // Stop a running execution immediately. Two things happen in order:
    //  1) the browser stops the execute request and updates the UI, so the user sees one
    //     clear cancel notice; and
    //  2) the cancel mutation reaches the Python engine, which aborts the in-flight node and
    //     its LLM call (stops the token burn), so the work is halted server-side too.
    const handleCancel = async () => {
        const controller = abortControllerRef.current;
        if (!controller) return;

        abortControllerRef.current = null;
        controller.abort();
        setMessages(prev => [...prev, { type: 'system', text: 'Execution cancelled by user.' }]);
        setGraphStatus('idle');
        setLoading(false);

        try {
            await fetchGraphQL(CANCEL_EXECUTION_MUTATION, { graphId: selected, threadId });
        } catch (err) {
            console.warn('cancel execution request failed', err);
        }
    };

    const handleSaveLayout = async () => {
        if (!renderState.graphId) return;
        if (!requireAccount('save the layout')) return;
        const positions = nodes.map(n => ({ nodeId: n.id, x: n.position.x, y: n.position.y }));
        await fetchGraphQL(SAVE_MUTATION, { graphId: renderState.graphId, positions });
        // The layout changed, so the remembered viewport is outdated - refit on the next open.
        viewportsRef.current.delete(renderState.graphId);
        showToast("Layout saved", "success");
    };

    // Re-arranges the nodes of the graph on the canvas with the size-aware dagre layout and stores
    // the result. The node sizes are estimated from their text, so tall nodes no longer overlap -
    // see estimateNodeSize() in constants.js. The viewport is refitted afterwards because the
    // whole arrangement changes.
    const handleAutoLayout = async () => {
        if (!renderState.graphId || !nodes.length || aligning) return;
        if (!requireAccount('change the layout')) return;
        setAligning(true);
        try {
            const aligned = layoutGraph(nodes, edges, layoutDir);
            setNodes(aligned);
            viewportsRef.current.delete(renderState.graphId);
            // Bumping seq remounts the canvas, which then animates a fit of the new arrangement.
            setRenderState(prev => ({ ...prev, seq: prev.seq + 1, fitMode: 'readable' }));

            const positions = aligned.map(n => ({ nodeId: n.id, x: n.position.x, y: n.position.y }));
            await fetchGraphQL(SAVE_MUTATION, { graphId: renderState.graphId, positions });
            showToast(
                layoutDir === 'LR' ? "Aligned left → right and saved" : "Aligned top → bottom and saved",
                "success"
            );
        } catch (err) {
            console.error("❌ Auto layout failed:", err);
            showToast("Auto layout failed: " + err.message, "error", 6000);
        } finally {
            setAligning(false);
        }
    };

    const handleDelete = async (e, id) => {
        e.stopPropagation();
        if (!requireAccount('delete a graph')) return;
        if(!window.confirm("Delete?")) return;
        await fetchGraphQL(DELETE_MUTATION, { graphId: id });
        setGraphs(prev => prev.filter(g => g.graphId !== id));

        // The deleted graph may be the one on the canvas: clear it, otherwise the canvas keeps
        // showing (and offering to save / auto-layout) a graph that no longer exists.
        if (selected === id) setSelected(null);
        if (renderState.graphId === id) {
            loadSeqRef.current += 1;           // drop any in-flight answer for the deleted graph
            viewportsRef.current.delete(id);   // its remembered viewport is meaningless now
            setNodes([]);
            setEdges([]);
            setSelectedNodeId(null);
            setSelectedEdge(null);
            setActiveNodeIds(new Set());
            setRewindOriginNodeId(null);
            setGraphProviders([]);
            setGraphLlm({ provider: '', model: '', nodeOverrides: [] });
            setRenderState(prev => ({ ...prev, graphId: null, status: 'idle', error: null }));
        }
    };

    const resetThread = () => {
        setThreadId(Date.now().toString());
        setMessages([]);
        setHistoryItems([]);
        setActiveNodeIds(new Set());
        setGraphStatus('idle');
        setRewindOriginNodeId(null);
        setCopilotMessages([]);
    };

    const copyThreadId = () => {
        navigator.clipboard.writeText(threadId).then(() => { setCopiedThread(true); setTimeout(() => setCopiedThread(false), 2000); });
    };

    const copyGraphId = (id) => {
        navigator.clipboard.writeText(id).then(() => { setCopiedGraph(id); setTimeout(() => setCopiedGraph(null), 2000); });
    };

    const formatTimestamp = (ts) => { try { return new Date(ts).toLocaleString(); } catch { return ts; } };

    // Use Labels in History
    const getNodeDisplayName = (id) => {
        if (!id) return "Start";
        if (id.startsWith("Pending:")) {
            const match = id.match(/'([^']+)'/);
            const nodeId = match ? match[1] : id;
            return `Next: ${nodeLabels[nodeId] || nodeId}`;
        }
        return nodeLabels[id] || id;
    };

    // --- Rewind Logic ---
    const handleRewind = async (stateJson, nodeId) => {
        if (!requireAccount('replay a step')) return;
        if (!window.confirm("Rewind to this state? You can then send a new message to continue from here.")) return;

        try {
            const data = await fetchGraphQL(REWIND_MUTATION, {
                graphId: selected,
                threadId: threadId,
                stateJson: JSON.stringify(stateJson),
                targetNodeId: nodeId
            });

            if(data.rewindGraph.success) {
                console.log("State rewound. Switching to Chat.");
                setModalData(null);
                setActiveTab('chat');
                setInput("Continue from previous step.");

                // 1. Mark the origin node to receive the Purple highlight
                setRewindOriginNodeId(nodeId);

                // 2. Fetch the NEW history from the backend.
                // This naturally updates activeNodeIds to ONLY include nodes up to the rewind point (keeping them green),
                // and automatically drops nodes that happened after (reverting them to default color).
                await loadHistory();

            } else {
                showToast("Rewind failed: " + data.rewindGraph.message, "error", 6000);
            }
        } catch (e) {
            showToast("Error: " + e.message, "error", 6000);
        }
    };

    const handleCopilotSend = async () => {
        if (!copilotInput.trim() || !selected) return;
        if (!requireAccount('use the copilot')) return;

        const userText = copilotInput;

        // Add user message to local state immediately for UI responsiveness
        const updatedHistory = [...copilotMessages, { role: 'user', text: userText }];
        setCopilotMessages(updatedHistory);
        setCopilotInput("");
        setCopilotLoading(true);

        try {
            const data = await fetchGraphQL(COPILOT_MUTATION, {
                graphId: selected,
                threadId: threadId,
                message: userText,
                chatHistory: JSON.stringify(updatedHistory),
                selectedNodeId: selectedNodeId,
                selectedEdgeJson: selectedEdge ? JSON.stringify(selectedEdge) : null,
                // null means "inherit": the service falls back to COPILOT_* then LLM_*.
                copilotProvider: copilotLLM.provider || null,
                copilotModel: copilotLLM.model || null
            });

            const result = data.askCopilot;
            if (result.success) {
                // llmBilling records who paid: "user" (their personal key) or "service".
                setCopilotMessages(prev => [...prev, {
                    role: 'ai',
                    text: result.aiResponse,
                    tokens: result.totalTokens || -1,
                    llmBilling: result.llmBilling || ''
                }]);
            } else {
                setCopilotMessages(prev => [...prev, { role: 'error', text: result.errorMessage }]);
            }
        } catch (err) {
            setCopilotMessages(prev => [...prev, { role: 'error', text: err.message }]);
        } finally {
            setCopilotLoading(false);
        }
    };

    return (
        <React.Fragment>
            {/* Notifications (replaces the blocking alert() popups) */}
            <Toast toast={toast} onDismiss={dismissToast} />

            {/* Modal */}
            <StateModal
                modalData={modalData} modalViewMode={modalViewMode}
                setModalData={setModalData} setModalViewMode={setModalViewMode}
                handleRewind={handleRewind} getNodeDisplayName={getNodeDisplayName}
                formatTimestamp={formatTimestamp}
            />

            {/* Sidebar */}
            <Sidebar
                graphs={graphs} selected={selected} collapsed={collapsed}
                setCollapsed={setCollapsed} onSelectGraph={handleSelectGraph}
                copyGraphId={copyGraphId} copiedGraph={copiedGraph} handleDelete={handleDelete}
                realBalance={realBalance}
                onUserLoggedIn={handleUserLoggedIn}
                session={session}
                onOpenLlmSettings={() => setShowLlmSettings(true)}
                onOpenUsers={() => setShowUsers(true)}
                hasPersonalKeys={savedKeyProviders.length > 0}
                onExportGraph={handleExportGraph}
                onImportGraph={handleImportGraph}
            />

            {/* Personal LLM key manager - one modal, opened from the sidebar and from the
                chat's "you are about to bill the shared key" hint. */}
            <LlmSettings
                open={showLlmSettings}
                onClose={() => setShowLlmSettings(false)}
                onChanged={loadSavedKeys}
            />

            {/* The user directory: who else works in this deployment. */}
            <UsersModal
                open={showUsers}
                onClose={() => setShowUsers(false)}
                currentUsername={session.username || ''}
            />

            {/* Main Content */}
            <div className="main-area">
                <div className="canvas-container">
                    {/* Which LLM a run of the loaded graph will use. Read-only, and shown only
                        while a graph is actually mounted - the placeholder states below speak
                        for themselves when the canvas is empty. */}
                    {renderState.status === 'ready' && (
                        <div className="canvas-llm-badge" title={llmBadgeTooltip}>
                            <span aria-hidden="true">🧠</span>
                            <b>{llmBadgeModel || 'Provider default'}</b>
                            <span className="canvas-llm-provider">{llmBadgeProvider || 'server default'}</span>
                            {graphLlm.nodeOverrides.length > 0 && (
                                <span className="canvas-llm-overrides">
                                    +{graphLlm.nodeOverrides.length} node override{graphLlm.nodeOverrides.length === 1 ? '' : 's'}
                                </span>
                            )}
                        </div>
                    )}
                    <div className="canvas-actions">
                        <button
                            className="save-layout-btn"
                            onClick={handleSaveLayout}
                            disabled={!canvasKey || !isLoggedIn}
                            title={isLoggedIn ? '' : 'Sign in to save the layout'}
                        >Save Layout</button>
                        <div className="layout-dir" role="group" aria-label="Auto layout direction">
                            <button
                                className={layoutDir === 'TB' ? 'active' : ''}
                                onClick={() => setLayoutDir('TB')}
                                title="Auto layout: top to bottom"
                            >↓</button>
                            <button
                                className={layoutDir === 'LR' ? 'active' : ''}
                                onClick={() => setLayoutDir('LR')}
                                title="Auto layout: left to right (horizontal)"
                            >→</button>
                        </div>
                        <button
                            className="auto-layout-btn"
                            onClick={handleAutoLayout}
                            disabled={!canvasKey || aligning || !isLoggedIn}
                            title={isLoggedIn ? '' : 'Sign in to change the layout'}
                        >
                            {aligning ? 'Aligning…' : 'Auto Layout'}
                        </button>
                    </div>
                    {canvasKey ? (
                        <ReactFlow
                            key={canvasKey}
                            nodes={nodes}
                            edges={edges}
                            onNodesChange={onNodesChange}
                            onEdgesChange={onEdgesChange}
                            defaultViewport={storedViewport || undefined}
                            fitView={!storedViewport}
                            fitViewOptions={fitViewOptions}
                            minZoom={0.05}
                            maxZoom={2}
                            // Dragging a node is an edit: the new position is saved into the
                            // shared definition, so a guest may look but not move anything.
                            // Selecting a node stays possible - it only highlights it.
                            nodesDraggable={isLoggedIn}
                            onMoveEnd={(event, viewport) => {
                                if (renderState.graphId) viewportsRef.current.set(renderState.graphId, viewport);
                            }}
                            onNodeClick={(event, node) => {
                                setSelectedNodeId(node.id);
                                setSelectedEdge(null);
                            }}
                            onEdgeClick={(event, edge) => {
                                setSelectedEdge({
                                    source: edge.source,
                                    target: edge.target,
                                    condition: edge.label || "None (unconditional)"
                                });
                                setSelectedNodeId(null);
                            }}
                            onPaneClick={() => {
                                setSelectedNodeId(null);
                                setSelectedEdge(null);
                            }}
                        >
                            <Background />
                            <Controls />
                        </ReactFlow>
                    ) : (
                        <div className={`canvas-message${canvasPlaceholder === 'error' || canvasPlaceholder === 'list-error' ? ' error' : ''}`}>
                            {canvasPlaceholder === 'error' && (
                                <>
                                    <strong>Failed to load the graph.</strong>
                                    <span className="canvas-message-detail">{renderState.error}</span>
                                    <button onClick={() => loadGraph(renderState.graphId)}>Retry</button>
                                </>
                            )}
                            {canvasPlaceholder === 'loading-graph' && <span>Loading graph…</span>}
                            {canvasPlaceholder === 'loading-list' && <span>Loading graph list…</span>}
                            {canvasPlaceholder === 'list-error' && (
                                <>
                                    <strong>Failed to load the graph list.</strong>
                                    <span className="canvas-message-detail">{graphsError}</span>
                                    <button onClick={loadGraphList}>Retry</button>
                                </>
                            )}
                            {canvasPlaceholder === 'empty' && (
                                <>
                                    <strong>No graphs yet.</strong>
                                    <span className="canvas-message-detail">Create a graph to open it here.</span>
                                    <button onClick={() => window.location.href = 'builder.html?isNew=true'}>+ New Graph</button>
                                </>
                            )}
                            {canvasPlaceholder === 'none-selected' && (
                                <>
                                    <strong>No graph selected.</strong>
                                    <span className="canvas-message-detail">Pick a graph in the sidebar to open it.</span>
                                </>
                            )}
                        </div>
                    )}
                </div>

                {/* Chat Area */}
                <ChatPanel
                    activeTab={activeTab} setActiveTab={setActiveTab} selected={selected}
                    threadId={threadId} copiedThread={copiedThread} copiedGraph={copiedGraph}
                    copyThreadId={copyThreadId} copyGraphId={copyGraphId} resetThread={resetThread}
                    panelHeight={panelHeight} panelRef={panelRef} startResizing={startResizing}
                    messages={messages} graphStatus={graphStatus} loading={loading}
                    input={input} setInput={setInput} handleExecute={handleExecute}
                    handleCancel={handleCancel} chatEndRef={chatEndRef}
                    historyItems={historyItems} setModalData={setModalData}
                    getNodeDisplayName={getNodeDisplayName} handleRewind={handleRewind}
                    copilotMessages={copilotMessages} copilotInput={copilotInput}
                    setCopilotInput={setCopilotInput} copilotLoading={copilotLoading}
                    handleCopilotSend={handleCopilotSend}
                    copilotLLM={copilotLLM} setCopilotLLM={setCopilotLLM}
                    formatTimestamp={formatTimestamp}
                    missingKeyProviders={isLoggedIn ? missingKeyProviders : []}
                    serviceKeyForbidden={billingSettings.serviceKeyForbidden}
                    serviceKeyEnabled={billingSettings.serviceKeyEnabled}
                    defaultProvider={billingSettings.defaultProvider}
                    savedKeyProviders={isLoggedIn ? savedKeyProviders : []}
                    graphUsesServerDefault={renderState.status === 'ready' && graphProviders.length === 0}
                    graphHasDocumentNode={graphHasDocumentNode}
                    selectedGraphName={graphs.find(g => g.graphId === selected)?.graphName || ''}
                    onOpenLlmSettings={() => setShowLlmSettings(true)}
                    session={session}
                    documentSlots={documentSlotList}
                    attachments={attachments}
                    attachmentUploading={attachmentUploading}
                    attachmentError={attachmentError}
                    onPickAttachment={handlePickAttachment}
                    onClearAttachment={handleClearAttachment}
                />
            </div>
        </React.Fragment>
    );
}

// Vite/React 18 uses createRoot
const root = createRoot(document.getElementById('root'));
root.render(<App />);
