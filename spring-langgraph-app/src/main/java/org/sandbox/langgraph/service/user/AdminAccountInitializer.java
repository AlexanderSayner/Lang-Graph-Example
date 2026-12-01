package org.sandbox.langgraph.service.user;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.sandbox.langgraph.config.props.AdminAccountProperties;
import org.sandbox.langgraph.core.model.UserEntity;
import org.sandbox.langgraph.core.repository.UserRepository;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.UUID;

/**
 * Keeps the operator's own account in a known state.
 *
 * <p>Registration is closed by default, so the deployment needs a way in that does not
 * depend on a signup form. This runner makes sure the account named in
 * {@code app.admin.username} exists and that its password is the configured one - on every
 * start.</p>
 *
 * <p>Re-setting the password on every start is the point, not a side effect: it means the
 * operator can always get in (the password lives in the environment, not in a database row
 * somebody may have changed), and it means a deployment that was reconfigured does not keep
 * an old password nobody knows any more. The cost is that changing
 * {@code app.admin.password} takes effect at the next restart, not at the next request.</p>
 *
 * <p>The account is ordinary: an id, a name and a BCrypt hash, {@code ROLE_USER}, nothing
 * more. It is not an escalation and it grants no rights the other accounts do not have.</p>
 *
 * <p>Nothing happens when {@code app.admin.username} or {@code app.admin.password} is unset -
 * a deployment that did not ask for this account does not get one, and no password is read
 * at all.</p>
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class AdminAccountInitializer implements ApplicationRunner {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final AdminAccountProperties adminProperties;

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (!adminProperties.enabled()) {
            // Not configured: no account, no password read, no behaviour change at all.
            log.debug("No operator account configured - skipping the account bootstrap");
            return;
        }

        String username = adminProperties.username();
        String encoded = passwordEncoder.encode(adminProperties.password());

        var existing = userRepository.findByUsername(username);
        if (existing.isPresent()) {
            UserEntity user = existing.get();
            // The hash is re-encoded on every start, so the stored hash differs every time -
            // that is normal for BCrypt (it salts), and the password still verifies.
            user.setPasswordHash(encoded);
            userRepository.save(user);
            log.info("Operator account '{}' is ready (password reset from the configuration)",
                    username);
            return;
        }

        UserEntity admin = new UserEntity(
                UUID.randomUUID(), username, encoded, Instant.now());
        userRepository.save(admin);
        log.info("Created the operator account '{}' - it is the way into a deployment with "
                + "closed registration", username);
    }
}
