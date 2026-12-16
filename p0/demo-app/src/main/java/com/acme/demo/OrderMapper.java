package com.acme.demo;

import java.util.concurrent.atomic.AtomicLong;

public class OrderMapper {
    private final AtomicLong sequence = new AtomicLong(500000L);

    public long nextId() {
        return sequence.incrementAndGet();
    }

    public long insert(long orderId, String orderNo, double amount) {
        try {
            Thread.sleep(8L);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return orderId;
    }
}
