package com.acme.demo;

public interface OrderStatsMXBean {
    long getProcessedCount();
    long getFailureCount();
    long getLastLatencyMs();
    String getServiceVersion();
}
