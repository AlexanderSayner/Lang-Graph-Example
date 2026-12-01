package org.sandbox.langgraph.config.props;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Whether new accounts may be created, and what the refusal says.
 *
 * <p>A public deployment must not let anybody sign up: the account list is the only thing
 * standing between the service and a spam wave, and every account can spend the operator's
 * LLM credits. So self-service registration is <b>off by default</b> ({@code DISABLED}) and an
 * account is created by the operator - either by flipping {@code APP_REGISTRATION_MODE=OPEN}
 * for the moment it takes to register the first account, or by inserting the row directly
 * (a BCrypt hash).</p>
 *
 * <p>The refusal is deliberately explicit rather than a silent "no": the UI shows the very
 * message configured here, so a visitor learns that accounts are granted by hand and whom to
 * ask, instead of wondering whether the form is broken.</p>
 *
 * <p>The check lives in the <em>service</em>, not only in the UI: the UI hides its Register
 * button, but the mutation itself refuses as well - otherwise the endpoint would still be
 * callable by hand, which is exactly the hole this setting exists to close.</p>
 *
 * <p><b>Planned.</b> A third mode, {@code APPROVAL}, will turn self-service registration into
 * a request an operator approves by hand (a {@code status} column on {@code app.users}, a
 * pending-users list and approve/reject mutations). It is deliberately not implemented yet:
 * the column, the roles and the admin surface are one decision, and half of it would only
 * be dead code. Until then {@code DISABLED} (no registration at all) and {@code OPEN}
 * (self-service, as before) are the only modes.</p>
 */
@ConfigurationProperties(prefix = "app.registration")
public record RegistrationProperties(
        Mode mode,
        String message
) {

    public enum Mode {
        /** Nobody may sign up; accounts are created by the operator. */
        DISABLED,
        /** Self-service registration, as before. */
        OPEN
    }

    public RegistrationProperties {
        mode = (mode == null) ? Mode.DISABLED : mode;
        message = (message == null || message.isBlank()) ? DEFAULT_MESSAGE : message.trim();
    }

    /** What the refusal says when nothing else was configured. */
    public static final String DEFAULT_MESSAGE =
            "Registration is closed. Ask the administrator for an account.";

    /** True when a visitor may create an account on their own. */
    public boolean enabled() {
        return mode == Mode.OPEN;
    }
}
