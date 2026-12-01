package org.sandbox.langgraph.controller;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.jspecify.annotations.NonNull;
import org.reactivestreams.Publisher;
import org.sandbox.langgraph.core.model.ExecutionEventType;
import org.sandbox.langgraph.dto.graphql.input.BuildGraphInput;
import org.sandbox.langgraph.dto.graphql.input.ExecuteGraphInput;
import org.sandbox.langgraph.dto.graphql.input.NodePositionInput;
import org.sandbox.langgraph.dto.graphql.input.UpdateGraphStateInput;
import org.sandbox.langgraph.dto.graphql.payload.*;
import org.sandbox.langgraph.dto.graphql.payload.redis.GraphViewData;
import org.sandbox.langgraph.dto.graphql.payload.redis.GraphViewPayload;
import org.sandbox.langgraph.exception.LangGraphException;
import org.sandbox.langgraph.mapper.GraphViewMapper;
import org.sandbox.langgraph.service.CopilotService;
import org.sandbox.langgraph.service.GraphExecutionAggregator;
import org.sandbox.langgraph.service.LangGraphGrpcService;
import org.sandbox.langgraph.service.PostgresGraphViewService;
import org.sandbox.langgraph.service.ui.PostgresGraphCoordinatesService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.graphql.data.method.annotation.Argument;
import org.springframework.graphql.data.method.annotation.MutationMapping;
import org.springframework.graphql.data.method.annotation.QueryMapping;
import org.springframework.graphql.data.method.annotation.SubscriptionMapping;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Controller;
import org.springframework.validation.annotation.Validated;
import reactor.core.publisher.Mono;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The graph operations the UI drives.
 *
 * <p><b>Who may call what.</b> Reading a graph (its list and its definition) is open -
 * that is the catalogue, and it is what makes the app browsable without an account. Everything
 * that <em>spends</em> something or <em>changes</em> something is not:</p>
 * <ul>
 *   <li>the chat - {@code executeGraph}, {@code executeGraphStream}, {@code askCopilot},
 *       {@code cancelGraphExecution}, {@code rewindGraph}, {@code updateGraphState} - runs a
 *       graph, which costs the operator LLM credits and writes checkpoints;</li>
 *   <li>the history reads ({@code getGraphState}, {@code getExecutionHistory}) belong to the
 *       same conversation, so they travel with it;</li>
 *   <li>the edits - {@code buildGraph}, {@code saveGraphCoordinates}, {@code deleteGraph} -
 *       change a definition that every account shares.</li>
 * </ul>
 *
 * <p>The guards are {@code @PreAuthorize("!isAnonymous()")} and not
 * {@code isAuthenticated()}: Spring Security reports an anonymous {@code AuthenticationToken}
 * as authenticated, so the latter would wave a signed-out caller straight through to the
 * service, where it would fail with a 500 instead of a refusal. An anonymous caller gets
 * {@code UNAUTHENTICATED} / "Authentication required" (see {@code GraphQlExceptionHandler}).</p>
 */
@Controller
@RequiredArgsConstructor
@Validated
public class LangGraphController {

    private static final Logger log = LoggerFactory.getLogger(LangGraphController.class);

    private final LangGraphGrpcService langGraphService;
    private final PostgresGraphViewService graphViewService;
    private final GraphViewMapper graphStorageMapper;
    private final PostgresGraphCoordinatesService coordinatesService;
    private final CopilotService copilotService;
    private final GraphExecutionAggregator aggregator;

    // Reading a graph is open: the catalogue is what a visitor may browse without an account.

    @QueryMapping
    public @NonNull GraphListPayload listGraphs(@Argument int pageSize, @Argument String pageToken) {
        return langGraphService.listGraphs(pageSize, pageToken);
    }

    // The definition of a graph is public too: it is the catalogue a visitor browses, and
    // nothing in it is secret - no credentials, no keys.

    @QueryMapping
    public @NonNull GraphViewPayload getGraphView(@Argument String graphId) {
        log.info("Getting graph view for: {}", graphId);
        GraphViewData graph = graphViewService.getGraphViewData(graphId);
        return graphStorageMapper.toPayload(graph);
    }

    // The chat and the history that belongs to it: one account's conversation is nobody
    // else's business, and a run costs the operator real money.

    @PreAuthorize("!isAnonymous()")
    @QueryMapping
    public @NonNull GraphStatePayload getGraphState(@Argument String graphId, @Argument String threadId) {
        return langGraphService.getGraphState(graphId, threadId);
    }

    @PreAuthorize("!isAnonymous()")
    @QueryMapping
    public @NonNull GraphHistoryPayload getExecutionHistory(@Argument String graphId, @Argument String threadId) {
        log.info("Getting execution history for: '{}'-'{}'", graphId, threadId);
        return langGraphService.getExecutionHistory(graphId, threadId);
    }

    @QueryMapping
    public @NonNull LlmModelsPayload llmModels(@Argument String provider) {
        return langGraphService.listLlmModels(provider);
    }

    // Editing: a graph definition is shared by every account, so writing one is a change
    // and not a read.

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public @NonNull BuildGraphPayload buildGraph(@Valid @Argument BuildGraphInput input) {
        log.info("Building graph mutation: {}", input.graphId());
        return langGraphService.buildGraph(input);
    }

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public Mono<@NonNull ExecuteGraphPayload> executeGraph(@Valid @Argument ExecuteGraphInput input) {
        log.info("Executing graph: {}", input.graphId());
        // No defaultIfEmpty: GraphExecutionAggregator uses Flux.reduce(seed, ...), which
        // emits the seed for an empty stream (pinned by GraphExecutionAggregatorTest), so
        // this Mono is never empty.
        return aggregator.aggregate(langGraphService.executeGraphStream(input, false))
                .onErrorResume(e -> {
                    log.error("Graph execution failed for {}: {}", input.graphId(), e.getMessage(), e);
                    return Mono.just(new ExecuteGraphPayload(
                            false,
                            null,
                            ExecutionEventType.ERROR,
                            null,
                            0,
                            "Execution failed: " + e.getMessage(),
                            // Unknown: the run failed before/during a model call, so we
                            // cannot honestly claim an owner for its tokens.
                            null
                    ));
                });
    }

    @PreAuthorize("!isAnonymous()")
    @SubscriptionMapping
    public Publisher<GraphExecutionEventPayload> executeGraphStream(@Valid @Argument ExecuteGraphInput input) {
        log.info("Streaming graph execution: {}", input.graphId());
        return langGraphService.executeGraphStream(input, true);
    }

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public @NonNull UpdateGraphStatePayload updateGraphState(@Valid @Argument UpdateGraphStateInput input) {
        log.info("Updating graph state: {}", input.graphId());
        return langGraphService.updateGraphState(input);
    }

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public @NonNull DeleteGraphPayload deleteGraph(@Argument String graphId) {
        log.info("Deleting graph: {}", graphId);
        return langGraphService.deleteGraph(graphId);
    }

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public @NonNull CancelGraphExecutionPayload cancelGraphExecution(
            @Argument String graphId,
            @Argument String threadId) {
        log.info("Cancelling graph execution: {} (thread {})", graphId, threadId);
        return langGraphService.cancelGraphExecution(graphId, threadId);
    }

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public @NonNull RewindGraphPayload rewindGraph(@Argument String graphId,
                                                   @Argument String threadId,
                                                   @Argument String stateJson,
                                                   @Argument String targetNodeId) {
        log.info("Rewinding graph: {}:{}:{}", graphId, threadId, stateJson);
        return langGraphService.rewindGraph(graphId, threadId, stateJson, targetNodeId);
    }

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public @NonNull GraphViewPayload saveGraphCoordinates(
            @Argument String graphId,
            @Argument List<NodePositionInput> positions) {

        Map<String, Map<String, Double>> coordsMap = new HashMap<>();
        if (positions != null) {
            for (NodePositionInput p : positions) {
                Map<String, Double> pos = new HashMap<>();
                pos.put("x", p.x());
                pos.put("y", p.y());
                coordsMap.put(p.nodeId(), pos);
            }
        }

        try {
            boolean savedSuccess = coordinatesService.saveCoordinates(graphId, coordsMap);
            if (!savedSuccess) {
                throw new LangGraphException.GraphNotFoundException(graphId);
            }
            GraphViewData graph = graphViewService.getGraphViewData(graphId);
            return graphStorageMapper.toPayload(graph);
        } catch (Exception e) {
            log.error("Error save graph coordinates for {}: {}", graphId, e.getMessage());
            return GraphViewPayload.error("Failed to save graph coordinates: " + e.getMessage());
        }
    }

    @PreAuthorize("!isAnonymous()")
    @MutationMapping
    public @NonNull CopilotGraphPayload askCopilot(
            @Argument String graphId,
            @Argument String threadId,
            @Argument String message,
            @Argument String copilotChatHistoryJson,
            @Argument String selectedNodeId,
            @Argument String selectedEdgeJson,
            @Argument String copilotProvider,
            @Argument String copilotModel
    ) {
        return copilotService.askCopilot(graphId, threadId, message, copilotChatHistoryJson, selectedNodeId,
                selectedEdgeJson, copilotProvider, copilotModel);
    }

    // Accumulation of the blocking run lives in GraphExecutionAggregator, shared
    // with the B2B ExecuteGraph RPC.
}
