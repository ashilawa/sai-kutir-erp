package com.saikutir.erp.security;

/** Holds the active society for the current request thread. Set by JwtAuthFilter, cleared after the request. */
public final class TenantContext {
    private static final ThreadLocal<Long> CURRENT = new ThreadLocal<>();

    private TenantContext() {}

    public static void set(Long societyId) { CURRENT.set(societyId); }
    public static Long get() { return CURRENT.get(); }
    public static void clear() { CURRENT.remove(); }

    public static long require() {
        Long id = CURRENT.get();
        if (id == null) throw new IllegalStateException("No active society for this request");
        return id;
    }
}
