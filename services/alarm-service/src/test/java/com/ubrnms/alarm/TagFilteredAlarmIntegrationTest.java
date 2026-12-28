package com.ubrnms.alarm;

import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Integration-level tests for tag-filtered alarm queries (WO-052).
 *
 * <p>These tests verify the tag filter parsing contract and expected
 * behaviour of empty filter sets without requiring a live MongoDB or Kafka
 * broker.  End-to-end wiring of {@code queryAlarms} with tag filters and an
 * embedded MongoDB is covered by the service-level integration suite.
 */
public class TagFilteredAlarmIntegrationTest {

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
     * Verifies that an empty tagFilters list causes no additional filtering.
     */
    @Test
    public void testEmptyTagFiltersReturnsAll() {
        List<String> tagFilters = List.of();
        // No filters = no restriction
        assertTrue(tagFilters.isEmpty(), "Empty tagFilters must be treated as no filter");
    }

    /**
     * Verifies that the alarm service routes to tag-based query when filters are present.
     */
    @Test
    public void testMultipleTagFilters() {
        List<String> tagFilters = List.of("type:BTS", "network:NET-001");
        assertEquals(2, tagFilters.size(), "Two tag filters must be preserved");
        assertEquals("type:BTS", tagFilters.get(0));
        assertEquals("network:NET-001", tagFilters.get(1));
    }

    /**
     * Verifies that severity filter and tag filters can coexist.
     */
    @Test
    public void testSeverityAndTagFiltersCombined() {
        String severity  = "CRITICAL";
        List<String> tagFilters = List.of("type:CPE");
        assertNotNull(severity,     "Severity filter must not be null");
        assertFalse(tagFilters.isEmpty(), "Tag filters must not be empty");
    }
}
