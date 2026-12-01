package org.sandbox.langgraph.dto.graphql.payload.user;

/**
 * Whether new accounts may be created, and what the refusal says.
 *
 * <p>A deployment fact, not user data - so it is readable without a session (like
 * {@code llmBillingSettings}): the sign-in form has to know whether to offer a Register
 * button at all, and that question must be answerable before anybody is signed in.</p>
 */
public record RegistrationSettingsPayload(
        Boolean enabled,
        String mode,
        String message
) {
}
