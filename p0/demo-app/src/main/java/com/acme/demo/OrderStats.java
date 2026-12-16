package com.acme.demo;

import java.util.concurrent.atomic.AtomicLong;

public class OrderStats implements OrderStatsMXBean {
    private final AtomicLong processed = new AtomicLong();
    private final AtomicLong failures = new AtomicLong();
    private final AtomicLong lastLatencyMs = new AtomicLong();

    public void recordSuccess(long latencyMs) {
        processed.incrementAndGet();
        lastLatencyMs.set(latencyMs);
    }

    public void recordFailure() {
        processed.incrementAndGet();
        failures.incrementAndGet();
    }

    @Override public long getProcessedCount() { return processed.get(); }
    @Override public long getFailureCount() { return failures.get(); }
    @Override public long getLastLatencyMs() { return lastLatencyMs.get(); }
    @Override public String getServiceVersion() { return OrderService.serviceVersion(); }
}
