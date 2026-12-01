package org.sandbox.langgraph.dto.graphql.payload.user;

/**
 * One account, as the UI may see it.
 *
 * <p>Only what an account is <em>named</em> by: no password hash, no LLM keys, no threads.
 * The hash in particular must never leave the server - it is the credential itself.</p>
 */
public record UserSummary(
        String userId,
        String username,
        String createdAt
) {
}
