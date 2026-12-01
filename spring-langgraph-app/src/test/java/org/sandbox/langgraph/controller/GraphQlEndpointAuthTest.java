package org.sandbox.langgraph.controller;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.sandbox.langgraph.config.SecurityConfig;
import org.springframework.security.access.prepost.PreAuthorize;

import java.lang.reflect.Method;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Which operations require an account, and which stay open.
 *
 * <p>These guards are the whole difference between "the UI hides the button" and "the server
 * refuses the call", so they are pinned by a test rather than by a comment: an operation that
 * loses its {@code @PreAuthorize} is a silent hole, and nobody notices until an anonymous
 * caller runs a graph on the operator's credits.</p>
 *
 * <p>The check is reflective on purpose. A behavioural test would need a running context and
 * an authenticated principal per case; what must not change is <em>which method carries which
 * guard</em>, and that is exactly what the reflection reads.</p>
 */
class GraphQlEndpointAuthTest {

    /** The guard used everywhere a signed-in account is required. */
    private static final String SESSION_REQUIRED = "!isAnonymous()";

    private static Method method(Class<?> type, String name, Class<?>... parameterTypes) {
        try {
            return type.getMethod(name, parameterTypes);
        } catch (NoSuchMethodException e) {
            throw new AssertionError("Method not found: " + type.getSimpleName() + "." + name, e);
        }
    }

    private static void assertRequiresSession(Method method) {
        PreAuthorize guard = method.getAnnotation(PreAuthorize.class);
        assertThat(guard)
                .as("%s must require a session", method.getName())
                .isNotNull();
        assertThat(guard.value()).isEqualTo(SESSION_REQUIRED);
    }

    private static void assertOpen(Method method) {
        assertThat(method.getAnnotation(PreAuthorize.class))
                .as("%s is meant to stay open", method.getName())
                .isNull();
    }

    @Test
    @DisplayName("the chat and its history require a session")
    void chatRequiresSession() {
        assertRequiresSession(method(LangGraphController.class, "executeGraph",
                org.sandbox.langgraph.dto.graphql.input.ExecuteGraphInput.class));
        assertRequiresSession(method(LangGraphController.class, "executeGraphStream",
                org.sandbox.langgraph.dto.graphql.input.ExecuteGraphInput.class));
        assertRequiresSession(method(LangGraphController.class, "askCopilot",
                String.class, String.class, String.class, String.class, String.class, String.class,
                String.class, String.class));
        assertRequiresSession(method(LangGraphController.class, "cancelGraphExecution",
                String.class, String.class));
        assertRequiresSession(method(LangGraphController.class, "rewindGraph",
                String.class, String.class, String.class, String.class));
        assertRequiresSession(method(LangGraphController.class, "updateGraphState",
                org.sandbox.langgraph.dto.graphql.input.UpdateGraphStateInput.class));
        assertRequiresSession(method(LangGraphController.class, "getGraphState",
                String.class, String.class));
        assertRequiresSession(method(LangGraphController.class, "getExecutionHistory",
                String.class, String.class));
    }

    @Test
    @DisplayName("editing a graph requires a session")
    void editingRequiresSession() {
        assertRequiresSession(method(LangGraphController.class, "buildGraph",
                org.sandbox.langgraph.dto.graphql.input.BuildGraphInput.class));
        assertRequiresSession(method(LangGraphController.class, "saveGraphCoordinates",
                String.class, List.class));
        assertRequiresSession(method(LangGraphController.class, "deleteGraph", String.class));
        assertRequiresSession(method(HttpRequestDebugController.class, "debugHttpRequest",
                org.sandbox.langgraph.dto.graphql.input.HttpRequestDebugInput.class));
    }


    @Test
    @DisplayName("the operator's balance and the user directory require a session")
    void balanceAndDirectoryRequireSession() {
        assertRequiresSession(method(YandexBillingController.class, "getYandexBalance"));
        assertRequiresSession(method(UserGraphQLController.class, "users"));
    }

    @Test
    @DisplayName("reading the catalogue stays open - browsing is not a change")
    void readingStaysOpen() {
        assertOpen(method(LangGraphController.class, "listGraphs", int.class, String.class));
        assertOpen(method(LangGraphController.class, "getGraphView", String.class));
        assertOpen(method(LangGraphController.class, "llmModels", String.class));
    }

    @Test
    @DisplayName("signing in and registering stay open - they are how a session is obtained")
    void authStaysOpen() {
        assertOpen(method(UserGraphQLController.class, "login", String.class, String.class,
                jakarta.servlet.http.HttpServletRequest.class, jakarta.servlet.http.HttpServletResponse.class));
        assertOpen(method(UserGraphQLController.class, "register", String.class, String.class,
                jakarta.servlet.http.HttpServletRequest.class, jakarta.servlet.http.HttpServletResponse.class));
        assertOpen(method(UserGraphQLController.class, "getCurrentUser"));
        // The sign-in form has to know whether to offer a Register button before anybody
        // is signed in - so this one is deliberately readable without a session.
        assertOpen(method(UserGraphQLController.class, "registrationSettings"));
        // Deployment facts, not user data.
        assertOpen(method(UserGraphQLController.class, "llmBillingSettings"));
    }

    @Test
    @DisplayName("method security is enabled - without it every guard above would be inert")
    void methodSecurityIsEnabled() {
        // Spring Security only evaluates @PreAuthorize from a proxy this annotation installs.
        // Without it an anonymous request reached the controller body and blew up there
        // instead of being refused up front.
        assertThat(SecurityConfig.class.getAnnotation(
                org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity.class))
                .isNotNull();
    }
}
