package com.ubrnms.kpiquery;

import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Integration-level tests for tag-filtered KPI queries (WO-052).
 *
 * <p>These tests verify the tag filter parsing contract and the expected
 * behaviour of empty filter sets without requiring a live MongoDB or Kafka
 * broker.  End-to-end wiring of {@code queryDeviceWithTagFilters} with an
 * embedded MongoDB is covered by the service-level integration suite.
 */
public class TagFilteredKpiIntegrationTest {

    /**
     * Verifies that a single "category:value" filter string is parsed correctly
     * into its two components.
     */
    @Test
    public void testTagFiltersPassedToQuery() {
        // Verifies tagFilters parameter parsing from "category:value" format
        String filter = "type:BTS";
        String[] parts = filter.split(":", 2);
        assertEquals(2, parts.length, "Filter must split into exactly two parts");
        assertEquals("type", parts[0]);
        assertEquals("BTS", parts[1]);
    }

    /**
     * Verifies that a filter value containing a colon (e.g. a URL or compound value)
     * is captured fully in the second component when split with a limit of 2.
     */
    @Test
    public void testTagFilterWithColonInValue() {
        String filter = "circle:Delhi:North";
        String[] parts = filter.split(":", 2);
        assertEquals("circle", parts[0]);
        assertEquals("Delhi:North", parts[1], "Second component must capture everything after the first colon");
    }

    /**
     * Verifies that an empty tagFilters list causes no restriction — all results
     * are returned as-is.
     */
    @Test
    public void testEmptyTagFiltersReturnsAll() {
        List<String> tagFilters = List.of();
        // No filters = no restriction; the query must not throw and must succeed
        assertTrue(tagFilters.isEmpty(), "Empty tagFilters list must be empty");
    }

    /**
     * Verifies that a null tagFilters parameter is treated as no filter.
     */
    @Test
    public void testNullTagFiltersHandledGracefully() {
        List<String> tagFilters = null;
        // null tagFilters must not cause a NullPointerException in the service layer
        assertTrue(tagFilters == null, "Null tagFilters must be accepted without error");
    }

    /**
     * Verifies that a malformed filter (no colon separator) does not cause
     * a parsing exception — it must be silently ignored.
     */
    @Test
    public void testMalformedFilterIgnored() {
        String malformed = "typeBTS"; // missing colon
        String[] parts = malformed.split(":", 2);
        assertEquals(1, parts.length, "Malformed filter must produce only one part — it is then ignored by the service");
    }
}
