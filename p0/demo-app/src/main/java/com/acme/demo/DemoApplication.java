package com.acme.demo;

import java.lang.management.ManagementFactory;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.management.MBeanServer;
import javax.management.ObjectName;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class DemoApplication {
    private static final Logger log = LoggerFactory.getLogger(DemoApplication.class);

    public static void main(String[] args) throws Exception {
        OrderService service = new OrderService(new InventoryClient(), new OrderMapper());
        HotfixTarget hotfixTarget = new HotfixTarget();
        OrderStats stats = new OrderStats();
        try {
            MBeanServer server = ManagementFactory.getPlatformMBeanServer();
            server.registerMBean(stats, new ObjectName("com.acme:type=OrderStats"));
        } catch (Exception e) {
            log.warn("mbean register failed: {}", e.toString());
        }

        final AtomicBoolean running = new AtomicBoolean(true);
        Runnable worker = () -> {
            int local = 0;
            while (running.get()) {
                long seq = OrderService.COUNTER.incrementAndGet();
                String sku = "SKU-" + (1000 + (int) (seq % 20));
                CreateOrderCmd cmd = new CreateOrderCmd("SO-" + seq, sku, (int) (seq % 4) + 1);
                long start = System.nanoTime();
                try {
                    OrderResult result = service.createOrder(cmd);
                    stats.recordSuccess((System.nanoTime() - start) / 1_000_000L);
                    if (local++ % 20 == 0) {
                        log.info("sample order {} -> {} ({})", cmd.orderNo(), result.orderNo(), result.status());
                    }
                } catch (RuntimeException e) {
                    stats.recordFailure();
                    log.warn("order {} failed: {}", cmd.orderNo(), e.getMessage());
                }
                try {
                    Thread.sleep(180L);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        };

        Thread t1 = new Thread(worker, "order-worker-1");
        Thread t2 = new Thread(worker, "order-worker-2");
        t1.setDaemon(true);
        t2.setDaemon(true);
        t1.start();
        t2.start();

        log.info("hotfix target message={}", hotfixTarget.message());
        log.info("demo app ready pid={}", ProcessHandle.current().pid());
        System.out.println("DEMO_READY pid=" + ProcessHandle.current().pid());
        System.out.flush();
        Thread.currentThread().join();
    }
}
