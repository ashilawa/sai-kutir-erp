package com.saikutir.erp.security;

/** The authenticated principal. societyId/role are null for a login-only token (before society selection). */
public record AuthUser(long userId, boolean platformAdmin, Long societyId, String role) {}
