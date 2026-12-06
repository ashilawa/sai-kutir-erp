package com.saikutir.erp.notify;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Generic SMS gateway adapter: POSTs {"to": "+91XXXXXXXXXX", "message": "...", "sender": "..."} as JSON with a
 * bearer token. Point app.sms.webhook-url at the provider (or a tiny relay that maps to its exact API).
 */
@Component
public class WebhookSmsSender implements SmsSender {

    private final String provider, url, token, senderId;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    public WebhookSmsSender(@Value("${app.sms.provider:none}") String provider, @Value("${app.sms.webhook-url:}") String url,
                            @Value("${app.sms.webhook-token:}") String token, @Value("${app.sms.sender-id:}") String senderId,
                            ObjectMapper mapper) {
        this.provider = provider;
        this.url = url;
        this.token = token;
        this.senderId = senderId;
        this.mapper = mapper;
    }

    @Override public boolean configured() { return "webhook".equalsIgnoreCase(provider) && url.startsWith("https://"); }
    @Override public String name() { return "webhook"; }

    @Override
    public String send(String mobile10, String text) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("to", "+91" + mobile10);
        body.put("message", text);
        if (!senderId.isBlank()) body.put("sender", senderId);
        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)));
        if (!token.isBlank()) req.header("Authorization", "Bearer " + token);
        HttpResponse<String> res = http.send(req.build(), HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() / 100 != 2) throw new IllegalStateException("SMS gateway returned HTTP " + res.statusCode());
        String b = res.body();
        return b == null ? null : b.substring(0, Math.min(120, b.length()));
    }
}
