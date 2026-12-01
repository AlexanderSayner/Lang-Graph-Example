package org.sandbox.langgraph;

import graphql.scalars.ExtendedScalars;
import graphql.schema.GraphQLEnumType;
import graphql.schema.GraphQLInputObjectType;
import graphql.schema.GraphQLModifiedType;
import graphql.schema.GraphQLNamedType;
import graphql.schema.GraphQLNonNull;
import graphql.schema.GraphQLObjectType;
import graphql.schema.GraphQLSchema;
import graphql.schema.GraphQLType;
import graphql.schema.idl.SchemaGenerator;
import graphql.schema.idl.SchemaParser;
import graphql.schema.idl.TypeDefinitionRegistry;
import graphql.schema.idl.RuntimeWiring;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static graphql.schema.idl.RuntimeWiring.newRuntimeWiring;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Verifies that the schema-first SDL (src/main/resources/graphql/schema.graphqls)
 * parses cleanly and that the strict enum contract (NodeType, ExecutionEventType,
 * HttpMethod, GraphStatus) is present with the expected values and wired onto the
 * right fields. This runs without Postgres/Redis/gRPC.
 */
class GraphQlSchemaContractTest {

    private static GraphQLSchema buildSchema() throws Exception {
        ClassPathResource resource = new ClassPathResource("graphql/schema.graphqls");
        TypeDefinitionRegistry registry = new SchemaParser()
                .parse(new InputStreamReader(resource.getInputStream(), StandardCharsets.UTF_8));

        RuntimeWiring wiring = newRuntimeWiring()
                .scalar(ExtendedScalars.Json)
                .scalar(ExtendedScalars.GraphQLLong)
                .build();

        return new SchemaGenerator().makeExecutableSchema(registry, wiring);
    }

    @Test
    @DisplayName("SDL parses and binds every enum reference without errors")
    void schemaParsesAndBinds() throws Exception {
        GraphQLSchema schema = buildSchema();
        assertThat(schema.getQueryType()).isNotNull();
    }

    @Test
    @DisplayName("Strict enums expose the exact expected value sets")
    void enumValueSetsAreStrict() throws Exception {
        GraphQLSchema schema = buildSchema();

        assertThat(enumValues(schema, "NodeType"))
                .containsExactlyInAnyOrder("START", "END", "ACTION", "HUMAN", "GRAPH",
                        "HTTP_REQUEST", "DOCUMENT");
        assertThat(enumValues(schema, "ExecutionEventType"))
                .containsExactlyInAnyOrder("START", "NODE_START", "NODE_END", "END", "WAITING_FOR_INPUT", "ERROR", "CANCELLED");
        assertThat(enumValues(schema, "HttpMethod"))
                .containsExactlyInAnyOrder("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS");
        assertThat(enumValues(schema, "GraphStatus"))
                .containsExactlyInAnyOrder("ACTIVE", "INACTIVE", "ERROR", "BUILDING");
    }

    @Test
    @DisplayName("Previously stringly-typed fields now bind to the strict enums")
    void fieldsUseEnumsNotStrings() throws Exception {
        GraphQLSchema schema = buildSchema();

        assertThat(fieldTypeName(schema, "NodeInput", "nodeType")).isEqualTo("NodeType");
        assertThat(fieldTypeName(schema, "HttpRequestDebugInput", "method")).isEqualTo("HttpMethod");
        assertThat(fieldTypeName(schema, "GraphNode", "nodeType")).isEqualTo("NodeType");
        assertThat(fieldTypeName(schema, "GraphExecutionEventPayload", "eventType")).isEqualTo("ExecutionEventType");
        assertThat(fieldTypeName(schema, "ExecuteGraphPayload", "eventType")).isEqualTo("ExecutionEventType");
        assertThat(fieldTypeName(schema, "GraphViewPayload", "status")).isEqualTo("GraphStatus");
        assertThat(fieldTypeName(schema, "GraphInfo", "status")).isEqualTo("GraphStatus");
    }

    @Test
    @DisplayName("NodeInput carries the optional position field so a build persists the layout")
    void nodeInputAcceptsPosition() throws Exception {
        GraphQLSchema schema = buildSchema();

        // A build must be able to save node coordinates in the same call as the definition, hanging
        // them off the node they belong to instead of a parallel BuildGraphInput.positions list.
        assertThat(fieldTypeName(schema, "NodeInput", "position")).isEqualTo("PositionInput");

        // The field itself is nullable, so clients that omit it (RequestExamples payloads, curl,
        // older frontends) still produce a valid build.
        GraphQLType positionType = ((GraphQLInputObjectType) schema.getType("NodeInput"))
                .getField("position").getType();
        assertThat(positionType).isNotInstanceOf(GraphQLNonNull.class);

        // PositionInput exposes the canvas coordinates as required floats.
        assertThat(fieldTypeName(schema, "PositionInput", "x")).isEqualTo("Float");
        assertThat(fieldTypeName(schema, "PositionInput", "y")).isEqualTo("Float");
        assertThat(((GraphQLInputObjectType) schema.getType("PositionInput")).getField("x").getType())
                .isInstanceOf(GraphQLNonNull.class);
        assertThat(((GraphQLInputObjectType) schema.getType("PositionInput")).getField("y").getType())
                .isInstanceOf(GraphQLNonNull.class);

        // The old top-level parallel list is gone - it duplicated nodeId and could drift from nodes.
        GraphQLInputObjectType buildInput = (GraphQLInputObjectType) schema.getType("BuildGraphInput");
        assertThat(buildInput.getField("positions")).isNull();

        // NodePositionInput and the standalone mutation the viewer (Save Layout / Auto Layout) uses
        // must stay available - they still need the flat nodeId + coordinates pair.
        assertThat(schema.getType("NodePositionInput")).isNotNull();
        assertThat(schema.getMutationType().getField("saveGraphCoordinates")).isNotNull();
    }

    @Test
    @DisplayName("The LLM model catalog query and types are exposed for the UI selectors")
    void llmModelsCatalogIsExposed() throws Exception {
        GraphQLSchema schema = buildSchema();

        // The UI calls this per selected provider to populate the model <datalist>; it must
        // stay a query returning the catalog payload with id/label entries.
        assertThat(schema.getQueryType().getField("llmModels")).isNotNull();
        assertThat(fieldTypeName(schema, "Query", "llmModels")).isEqualTo("LlmModelsPayload");
        assertThat(fieldTypeName(schema, "LlmModelsPayload", "models")).isEqualTo("LlmModel");
        assertThat(fieldTypeName(schema, "LlmModel", "id")).isEqualTo("String");
        assertThat(fieldTypeName(schema, "LlmModel", "label")).isEqualTo("String");
        assertThat(fieldTypeName(schema, "LlmModelsPayload", "source")).isEqualTo("String");
        assertThat(fieldTypeName(schema, "LlmModelsPayload", "errorMessage")).isEqualTo("String");
    }

    @Test
    @DisplayName("The LLM billing-settings query is exposed so the UI's pre-run hint can tell "
            + "a shared-key run from a refusal")
    void llmBillingSettingsIsExposed() throws Exception {
        GraphQLSchema schema = buildSchema();

        // The banner above the chat promises either "these nodes will run on the shared
        // service key" or "this will be refused" depending on the policy - both claims need
        // this query to be reachable (and, being deployment facts, without a session).
        assertThat(schema.getQueryType().getField("llmBillingSettings")).isNotNull();
        assertThat(fieldTypeName(schema, "Query", "llmBillingSettings"))
                .isEqualTo("LlmBillingSettingsPayload");
        assertThat(fieldTypeName(schema, "LlmBillingSettingsPayload", "policy")).isEqualTo("String");
        assertThat(fieldTypeName(schema, "LlmBillingSettingsPayload", "personalKeysEnabled"))
                .isEqualTo("Boolean");
        assertThat(fieldTypeName(schema, "LlmBillingSettingsPayload", "serviceKeyForbidden"))
                .isEqualTo("Boolean");
        // The engine's half: which provider an inheriting graph resolves (named in the hint,
        // nullable because an unreachable engine reports nothing rather than a guess) and
        // whether the shared key may be spent at all.
        assertThat(fieldTypeName(schema, "LlmBillingSettingsPayload", "defaultProvider"))
                .isEqualTo("String");
        // The same claim one level down: the model that default provider will call, nullable
        // for the same reason - an unreachable engine reports nothing rather than a name the
        // viewer would print as fact.
        assertThat(fieldTypeName(schema, "LlmBillingSettingsPayload", "defaultModel"))
                .isEqualTo("String");
        assertThat(fieldTypeName(schema, "LlmBillingSettingsPayload", "serviceKeyEnabled"))
                .isEqualTo("Boolean");
    }

    @Test
    @DisplayName("The execution-cancel mutation and payload are exposed for the UI's Cancel button")
    void cancelGraphExecutionMutationIsExposed() throws Exception {
        GraphQLSchema schema = buildSchema();

        // The viewer calls this to stop a runaway run without waiting for the node/LLM call
        // to finish, so the mutation and its payload must stay available.
        assertThat(schema.getMutationType().getField("cancelGraphExecution")).isNotNull();
        assertThat(fieldTypeName(schema, "Mutation", "cancelGraphExecution")).isEqualTo("CancelGraphExecutionPayload");

        // graphId + threadId identify the single logical run to stop.
        assertThat(fieldTypeName(schema, "CancelGraphExecutionPayload", "success")).isEqualTo("Boolean");
        assertThat(fieldTypeName(schema, "CancelGraphExecutionPayload", "cancelled")).isEqualTo("Boolean");
        assertThat(fieldTypeName(schema, "CancelGraphExecutionPayload", "message")).isEqualTo("String");
    }

    @Test
    @DisplayName("The user directory and the registration switch are exposed for the UI")
    void accountsQueriesAreExposed() throws Exception {
        GraphQLSchema schema = buildSchema();

        // The directory: who else works in this deployment. The UI lists it in a modal, so
        // the query and its three fields have to stay available.
        assertThat(schema.getQueryType().getField("users")).isNotNull();
        assertThat(fieldTypeName(schema, "Query", "users")).isEqualTo("UserSummary");
        assertThat(fieldTypeName(schema, "UserSummary", "userId")).isEqualTo("ID");
        assertThat(fieldTypeName(schema, "UserSummary", "username")).isEqualTo("String");
        assertThat(fieldTypeName(schema, "UserSummary", "createdAt")).isEqualTo("String");

        // The registration switch: the sign-in form needs it BEFORE anybody is signed in, so
        // it must stay a session-free query.
        assertThat(schema.getQueryType().getField("registrationSettings")).isNotNull();
        assertThat(fieldTypeName(schema, "Query", "registrationSettings"))
                .isEqualTo("RegistrationSettingsPayload");
        assertThat(fieldTypeName(schema, "RegistrationSettingsPayload", "enabled"))
                .isEqualTo("Boolean");
        assertThat(fieldTypeName(schema, "RegistrationSettingsPayload", "mode"))
                .isEqualTo("String");
        assertThat(fieldTypeName(schema, "RegistrationSettingsPayload", "message"))
                .isEqualTo("String");
    }

    private static List<String> enumValues(GraphQLSchema schema, String typeName) {
        GraphQLEnumType enumType = schema.getTypeAs(typeName);
        assertThat(enumType)
                .as("enum %s should exist", typeName)
                .isNotNull();
        return enumType.getValues().stream()
                .map(v -> v.getName())
                .toList();
    }

    private static String fieldTypeName(GraphQLSchema schema, String typeName, String field) {
        GraphQLType type = schema.getType(typeName);
        assertThat(type).as("type %s should exist", typeName).isNotNull();

        GraphQLType fieldType;
        if (type instanceof GraphQLObjectType obj) {
            fieldType = obj.getField(field).getType();
        } else if (type instanceof GraphQLInputObjectType input) {
            fieldType = input.getField(field).getType();
        } else {
            throw new AssertionError("Unexpected kind for " + typeName + ": " + type.getClass().getSimpleName());
        }
        // Unwrap NonNull/List wrappers so nullability does not affect the assertion,
        // then return the underlying named type's name (NOT toString(), which is verbose for enums).
        GraphQLType current = fieldType;
        while (current instanceof GraphQLModifiedType modified) {
            current = modified.getWrappedType();
        }
        return ((GraphQLNamedType) current).getName();
    }
}
