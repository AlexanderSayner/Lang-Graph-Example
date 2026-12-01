package org.sandbox.langgraph.config.props;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The registration switch: off by default, and the two modes mean what their names say.
 *
 * <p>The default matters more than the modes: a deployment that forgets to configure it must
 * come up closed, not open - an open signup on a public domain is exactly what this setting
 * exists to prevent.</p>
 */
class RegistrationPropertiesTest {

    @Test
    @DisplayName("registration is closed when nothing is configured")
    void closedByDefault() {
        RegistrationProperties properties = new RegistrationProperties(null, null);

        assertThat(properties.mode()).isEqualTo(RegistrationProperties.Mode.DISABLED);
        assertThat(properties.enabled()).isFalse();
    }

    @Test
    @DisplayName("an explicitly configured DISABLED mode is closed too")
    void disabledModeIsClosed() {
        RegistrationProperties properties =
                new RegistrationProperties(RegistrationProperties.Mode.DISABLED, "closed");

        assertThat(properties.enabled()).isFalse();
        assertThat(properties.message()).isEqualTo("closed");
    }

    @Test
    @DisplayName("the OPEN mode lets a visitor create an account")
    void openModeIsEnabled() {
        RegistrationProperties properties =
                new RegistrationProperties(RegistrationProperties.Mode.OPEN, "welcome");

        assertThat(properties.enabled()).isTrue();
    }

    @Test
    @DisplayName("a blank message falls back to the default wording")
    void blankMessageFallsBack() {
        RegistrationProperties properties =
                new RegistrationProperties(RegistrationProperties.Mode.DISABLED, "   ");

        assertThat(properties.message()).isEqualTo(RegistrationProperties.DEFAULT_MESSAGE);
    }
}
