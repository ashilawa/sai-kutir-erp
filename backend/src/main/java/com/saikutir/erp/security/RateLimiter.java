package com.saikutir.erp.security;

import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Sliding-window limiter for the public sign-in, OTP, registration and password-reset endpoints.
 * In-memory: correct for one application instance. With several instances behind a load balancer, move the
 * counters to Redis (same keys) or enforce the limits at the gateway as well.
 */
@Component
public class RateLimiter {

    private final Map<String, Deque<Long>> hits = new ConcurrentHashMap<>();

    /** Records a hit and throws 429 when more than {@code max} hits fall in the window. */
    public void check(String key, int max, Duration window, String message) {
        if (!tryAcquire(key, max, window)) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, message);
    }

    public boolean tryAcquire(String key, int max, Duration window) {
        long now = System.currentTimeMillis(), from = now - window.toMillis();
        Deque<Long> q = hits.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            while (!q.isEmpty() && q.peekFirst() < from) q.pollFirst();
            if (q.size() >= max) return false;
            q.addLast(now);
            return true;
        }
    }

    @Scheduled(fixedDelay = 600_000)
    void sweep() {
        long cutoff = System.currentTimeMillis() - Duration.ofHours(2).toMillis();
        hits.entrySet().removeIf(e -> { synchronized (e.getValue()) { return e.getValue().isEmpty() || e.getValue().peekLast() < cutoff; } });
    }
}
