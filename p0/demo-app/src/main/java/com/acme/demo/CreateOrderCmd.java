package com.acme.demo;

public record CreateOrderCmd(String orderNo, String skuId, int quantity) {}
