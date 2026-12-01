package org.sandbox.langgraph.config.props;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The operator's own account - the one that can always get in.
 *
 * <p>A deployment that closed self-service registration still needs a way IN: the operator
 * has to reach the chat, the builder and the user directory, and it must work on a fresh
 * database with no account in it. This is that way.</p>
 *
 * <p>The account is created on startup and its password is (re)set to the configured value
 * on every start, so it cannot drift and cannot be locked out by a forgotten password. The
 * password comes from the environment, never from the source: it is a credential.</p>
 *
 * <p>Everything here is opt-in. With no username configured there is no such account, no
 * password is ever read, and the deployment behaves exactly as before - a closed
 * registration simply means closed. That matters: a feature that creates an account with a
 * default password would be a back door the moment somebody deploys it without reading the
 * README.</p>
 *
 * <p>What this is NOT: an escalation for anybody. The account has no special rights - it
 * is an ordinary {@code ROLE_USER} with an ordinary id, and it appears in the user
 * directory like everybody else. It only guarantees that <em>somebody</em> can get in.</p>
 */
@ConfigurationProperties(prefix = "app.admin")
public record AdminAccountProperties(
        String username,
        String password
) {

    public AdminAccountProperties {
        username = (username == null) ? "" : username.trim();
        password = (password == null) ? "" : password.trim();
    }

    /**
     * True when the operator configured an account to bootstrap with.
     *
     * <p>Both halves are required: a username without a password would create an account
     * nobody can sign into, and a password without a username would have nowhere to go.</p>
     */
    public boolean enabled() {
        return !username.isBlank() && !password.isBlank();
    }
}
