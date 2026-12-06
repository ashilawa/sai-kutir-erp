package com.saikutir.erp.notify;

/**
 * SMS transport. One implementation is active, chosen by app.sms.provider:
 * <ul>
 *   <li>{@code none}    – SMS is switched off (messages are marked NOT_CONFIGURED).</li>
 *   <li>{@code webhook} – HTTP POST to a gateway (MSG91, Twilio, Gupshup, an in-house relay ...).</li>
 * </ul>
 * In India, commercial SMS must use DLT-registered sender ids and templates; register the OTP / bill / reminder
 * texts used in {@link NotificationTemplates} with the operator before going live.
 */
public interface SmsSender {
    boolean configured();
    /** @return the provider's message id (may be null). Throws on failure so the worker can retry. */
    String send(String mobile10, String text) throws Exception;
    String name();
}
