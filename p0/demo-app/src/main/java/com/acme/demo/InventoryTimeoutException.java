package com.acme.demo;

public class InventoryTimeoutException extends RuntimeException {
    public InventoryTimeoutException(String message) { super(message); }
}
