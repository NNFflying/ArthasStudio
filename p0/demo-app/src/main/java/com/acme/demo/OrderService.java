package com.acme.demo;

import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class OrderService {
    private static final Logger log = LoggerFactory.getLogger(OrderService.class);
    public static final AtomicLong COUNTER = new AtomicLong(1000L);
    private static final String SERVICE_VERSION = "1.0.0";

    private final InventoryClient inventoryClient;
    private final OrderMapper orderMapper;
    private final AtomicInteger failureCount = new AtomicInteger();

    public OrderService(InventoryClient inventoryClient, OrderMapper orderMapper) {
        this.inventoryClient = inventoryClient;
        this.orderMapper = orderMapper;
    }

    public OrderResult createOrder(CreateOrderCmd cmd) {
        log.info("create order start sku={} qty={}", cmd.skuId(), cmd.quantity());
        int quantity = cmd.quantity();
        String skuId = cmd.skuId();
        long orderId = orderMapper.nextId();
        InventoryResp resp = inventoryClient.reserve(skuId, quantity);
        double amount = round2(quantity * 29.9);
        if (!resp.success()) {
            failureCount.incrementAndGet();
            throw new InventoryTimeoutException("reserve failed: " + skuId);
        }
        long inserted = orderMapper.insert(orderId, cmd.orderNo(), amount);
        log.info("order created {} amount={} inserted={}", cmd.orderNo(), amount, inserted);
        return new OrderResult(cmd.orderNo(), amount, "CREATED");
    }

    public OrderResult createOrder(Long id, int quantity) {
        String sku = "SKU-" + (1000 + Math.abs(id.intValue() % 20));
        return createOrder(new CreateOrderCmd("SO-" + id, sku, quantity));
    }

    public int failureCount() {
        return failureCount.get();
    }

    public static String serviceVersion() {
        return SERVICE_VERSION;
    }

    static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
