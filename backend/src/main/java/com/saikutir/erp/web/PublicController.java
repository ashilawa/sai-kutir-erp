package com.saikutir.erp.web;

import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.concurrent.TimeUnit;

/** Unauthenticated, read-only assets. A society logo is not secret: it appears on the login-free bill print too. */
@RestController
public class PublicController {

    private final JdbcClient jdbc;

    public PublicController(JdbcClient jdbc) { this.jdbc = jdbc; }

    @GetMapping("/api/public/societies/{id}/logo")
    public ResponseEntity<byte[]> logo(@PathVariable long id) {
        var row = jdbc.sql("select logo_data, logo_type from societies where id = :id and logo_data is not null").param("id", id).query().listOfRows();
        if (row.isEmpty()) return ResponseEntity.notFound().build();
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType((String) row.get(0).get("logo_type")))
                .cacheControl(CacheControl.maxAge(30, TimeUnit.DAYS).cachePublic())
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
                .body((byte[]) row.get(0).get("logo_data"));
    }
}
