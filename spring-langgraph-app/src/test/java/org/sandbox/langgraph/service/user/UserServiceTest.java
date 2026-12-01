package org.sandbox.langgraph.service.user;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.sandbox.langgraph.config.props.RegistrationProperties;
import org.sandbox.langgraph.core.model.UserEntity;
import org.sandbox.langgraph.core.repository.UserRepository;
import org.sandbox.langgraph.core.repository.UserThreadRepository;
import org.sandbox.langgraph.dto.graphql.payload.user.AuthPayload;
import org.sandbox.langgraph.dto.graphql.payload.user.UserSummary;
import org.sandbox.langgraph.security.CurrentUser;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Registration and the user directory.
 *
 * <p>Two properties are pinned here. First, a closed deployment creates <em>nothing</em> and
 * does not even look at the username - otherwise the endpoint would answer "that name is
 * taken" to a stranger and become an account oracle. Second, the directory carries names and
 * nothing else: a password hash must never leave the service.</p>
 */
class UserServiceTest {

    private final UserRepository userRepository = mock(UserRepository.class);
    private final UserThreadRepository threadRepository = mock(UserThreadRepository.class);
    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder();
    private final CurrentUser currentUser = mock(CurrentUser.class);

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    private UserService serviceWith(RegistrationProperties.Mode mode) {
        return new UserService(userRepository, threadRepository, passwordEncoder, currentUser,
                new RegistrationProperties(mode, null));
    }

    @Test
    @DisplayName("a closed deployment refuses the registration and creates nothing")
    void closedRegistrationCreatesNothing() {
        UserService service = serviceWith(RegistrationProperties.Mode.DISABLED);

        AuthPayload payload = service.register("alice", "secret");

        assertThat(payload.success()).isFalse();
        assertThat(payload.username()).isNull();
        assertThat(payload.message()).isEqualTo(RegistrationProperties.DEFAULT_MESSAGE);
        verify(userRepository, never()).save(any());
        // The username is not even looked up: a refusal must not say whether the name is taken.
        verify(userRepository, never()).findByUsername(any());
    }

    @Test
    @DisplayName("an open deployment registers the account as before")
    void openRegistrationWorks() {
        UserService service = serviceWith(RegistrationProperties.Mode.OPEN);
        when(userRepository.findByUsername("alice")).thenReturn(Optional.empty());
        when(userRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        AuthPayload payload = service.register("alice", "secret");

        assertThat(payload.success()).isTrue();
        assertThat(payload.username()).isEqualTo("alice");
        verify(userRepository).save(any(UserEntity.class));
        // The account is signed in right away.
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNotNull();
    }

    @Test
    @DisplayName("an open deployment still refuses a name that is taken")
    void openRegistrationRefusesDuplicateName() {
        UserService service = serviceWith(RegistrationProperties.Mode.OPEN);
        when(userRepository.findByUsername("alice")).thenReturn(Optional.of(new UserEntity()));

        AuthPayload payload = service.register("alice", "secret");

        assertThat(payload.success()).isFalse();
        assertThat(payload.message()).isEqualTo("Username already taken");
        verify(userRepository, never()).save(any());
    }

    @Test
    @DisplayName("the directory lists names and creation dates, and no password hash")
    void directoryCarriesNoSecrets() {
        UserService service = serviceWith(RegistrationProperties.Mode.DISABLED);
        UUID id = UUID.fromString("11111111-1111-1111-1111-111111111111");
        UserEntity user = new UserEntity(id, "alice", "$2a$10$supersecrethash", Instant.parse("2024-01-02T03:04:05Z"));
        when(userRepository.findAllByOrderByCreatedAtAsc()).thenReturn(List.of(user));

        List<UserSummary> users = service.listUsers();

        assertThat(users).hasSize(1);
        assertThat(users.get(0).userId()).isEqualTo(id.toString());
        assertThat(users.get(0).username()).isEqualTo("alice");
        assertThat(users.get(0).createdAt()).isEqualTo("2024-01-02T03:04:05Z");
        // The hash is the credential itself - it must not be part of the answer.
        assertThat(users.get(0).toString()).doesNotContain("supersecrethash");
    }
}
