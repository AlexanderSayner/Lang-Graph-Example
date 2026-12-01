package org.sandbox.langgraph.controller;

import org.jspecify.annotations.NonNull;
import org.sandbox.langgraph.dto.graphql.customer.YandexBalancePayload;
import org.sandbox.langgraph.service.customer.YandexBillingService;
import org.springframework.graphql.data.method.annotation.QueryMapping;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Controller;

/**
 * The Yandex Cloud balance of the <em>deployment's</em> billing account.
 *
 * <p>Guarded: the balance is the operator's own money, not a deployment fact a visitor needs.
 * An anonymous visitor learns nothing about it - and the UI simply does not show the badge.</p>
 */
@Controller
public class YandexBillingController {

    private final YandexBillingService billingService;

    public YandexBillingController(YandexBillingService billingService) {
        this.billingService = billingService;
    }

    @PreAuthorize("!isAnonymous()")
    @QueryMapping
    public @NonNull YandexBalancePayload getYandexBalance() {
        return billingService.getBalance();
    }
}
