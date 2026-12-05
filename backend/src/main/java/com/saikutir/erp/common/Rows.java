package com.saikutir.erp.common;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

public final class Rows {
    private Rows() {}

    public static Map<String, Object> one(List<Map<String, Object>> rows, String what) {
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, what + " not found");
        return rows.get(0);
    }

    public static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
