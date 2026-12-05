package com.saikutir.erp.config;

import com.saikutir.erp.security.TenantContext;
import org.springframework.jdbc.datasource.DelegatingDataSource;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;

/**
 * Every connection borrowed from the pool is stamped with the current society
 * (PostgreSQL setting app.current_society_id). Row-Level Security policies use it,
 * so even a bug in a query cannot read or write another society's rows.
 * The setting is overwritten on every borrow, so it can never leak between requests.
 */
public class TenantAwareDataSource extends DelegatingDataSource {

    public TenantAwareDataSource(DataSource target) { super(target); }

    @Override
    public Connection getConnection() throws SQLException {
        return stamp(super.getConnection());
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        return stamp(super.getConnection(username, password));
    }

    private Connection stamp(Connection c) throws SQLException {
        Long id = TenantContext.get();
        try (PreparedStatement ps = c.prepareStatement("select set_config('app.current_society_id', ?, false)")) {
            ps.setString(1, id == null ? "" : id.toString());
            ps.execute();
        } catch (SQLException e) {
            c.close();
            throw e;
        }
        return c;
    }
}
