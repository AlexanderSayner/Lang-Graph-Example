package org.sandbox.langgraph.service.user;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.sandbox.langgraph.config.props.AdminAccountProperties;
import org.sandbox.langgraph.core.model.UserEntity;
import org.sandbox.langgraph.core.repository.UserRepository;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * The operator's account: it must exist, its password must verify, and it must not exist
 * at all when nobody asked for it.
 *
 * <p>The last part is the important one. A deployment that does not configure the account
 * must not get one - an account with a default password that nobody asked for is a back
 * door, and the whole point of the switch is that it is off unless it is turned on.</p>
 */
class AdminAccountInitializerTest {

    private final UserRepository userRepository = mock(UserRepository.class);
    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder();

    private AdminAccountInitializer initializer(String username, String password) {
        return new AdminAccountInitializer(userRepository, passwordEncoder,
                new AdminAccountProperties(username, password));
    }

    @Test
    @DisplayName("the account is created when it does not exist yet")
    void createsTheAccount() {
        when(userRepository.findByUsername("Alex")).thenReturn(Optional.empty());
        when(userRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        initializer("Alex", "secret").run(null);

        var saved = org.mockito.ArgumentCaptor.forClass(UserEntity.class);
        verify(userRepository).save(saved.capture());
        UserEntity admin = saved.getValue();
        assertThat(admin.getUsername()).isEqualTo("Alex");
        assertThat(admin.getUserId()).isNotNull();
        // The password is stored as a hash, never as text.
        assertThat(admin.getPasswordHash()).isNotEqualTo("secret").startsWith("$2");
        assertThat(passwordEncoder.matches("secret", admin.getPasswordHash())).isTrue();
    }

    @Test
    @DisplayName("an existing account gets the configured password back")
    void resetsThePasswordOfAnExistingAccount() {
        UUID id = UUID.randomUUID();
        UserEntity existing = new UserEntity(id, "Alex", "$2a$10$somethingelse", null);
        when(userRepository.findByUsername("Alex")).thenReturn(Optional.of(existing));
        when(userRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        initializer("Alex", "secret").run(null);

        var saved = org.mockito.ArgumentCaptor.forClass(UserEntity.class);
        verify(userRepository).save(saved.capture());
        UserEntity admin = saved.getValue();
        // The id is kept - the account's threads and keys belong to it.
        assertThat(admin.getUserId()).isEqualTo(id);
        assertThat(passwordEncoder.matches("secret", admin.getPasswordHash())).isTrue();
    }

    @Test
    @DisplayName("nothing is created when no account was configured")
    void doesNothingWhenNotConfigured() {
        initializer("", "").run(null);

        verify(userRepository, never()).save(any());
        verify(userRepository, never()).findByUsername(any());
    }

    @Test
    @DisplayName("a username without a password creates nothing - it would be unusable")
    void needsBothHalves() {
        initializer("Alex", "").run(null);

        verify(userRepository, never()).save(any());
    }
}
