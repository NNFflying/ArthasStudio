package com.acme.demo;

public class InventoryClient {
    public InventoryResp reserve(String skuId, int quantity) {
        boolean willFail = skuId != null && skuId.endsWith("9");
        try {
            Thread.sleep(willFail ? 70L : 18L);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (willFail) {
            return new InventoryResp(false, "reserve timeout for " + skuId);
        }
        if (quantity > 5) {
            return new InventoryResp(false, "quantity too large: " + quantity);
        }
        return new InventoryResp(true, "reserved " + quantity + " of " + skuId);
    }
}
