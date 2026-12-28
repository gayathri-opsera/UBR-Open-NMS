package com.ubrnms.inventory.model;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.*;

/**
 * Unit tests for DeviceTag (WO-004).
 *
 * Validates:
 *   AC1 — 'key' field is accessible via getKey() / setKey() (Lombok @Data)
 *   AC2 — JSON round-trip: serialises as {"key":"...","value":"..."}
 *   AC3 — All-args constructor works (via @AllArgsConstructor)
 *   AC4 — Default constructor produces null key/value (via @NoArgsConstructor)
 *   AC5 — equals/hashCode on key+value (Lombok @Data)
 */
class DeviceTagTest {

    private final ObjectMapper mapper = new ObjectMapper();

    // ── AC1: Lombok getters / setters ──────────────────────────────────────────

    @Test
    void setKey_and_getKey_work() {
        DeviceTag tag = new DeviceTag();
        tag.setKey("circle");
        assertThat(tag.getKey()).isEqualTo("circle");
    }

    @Test
    void setValue_and_getValue_work() {
        DeviceTag tag = new DeviceTag();
        tag.setValue("Mumbai");
        assertThat(tag.getValue()).isEqualTo("Mumbai");
    }

    // ── AC2: JSON serialisation ────────────────────────────────────────────────

    @Test
    void serialises_with_key_and_value_fields() throws Exception {
        DeviceTag tag = new DeviceTag("city", "Mumbai");
        String json = mapper.writeValueAsString(tag);
        assertThat(json).contains("\"key\"").contains("\"value\"");
        assertThat(json).doesNotContain("\"type\""); // 'type' must not appear in output
    }

    @Test
    void deserialises_from_json_with_key_field() throws Exception {
        // New format: {"key":"circle","value":"West"}
        String json = "{\"key\":\"circle\",\"value\":\"West\"}";
        DeviceTag tag = mapper.readValue(json, DeviceTag.class);
        assertThat(tag.getKey()).isEqualTo("circle");
        assertThat(tag.getValue()).isEqualTo("West");
    }

    // ── AC3: All-args constructor ──────────────────────────────────────────────

    @Test
    void allArgsConstructor_sets_key_and_value() {
        DeviceTag tag = new DeviceTag("model", "RRU-3200");
        assertThat(tag.getKey()).isEqualTo("model");
        assertThat(tag.getValue()).isEqualTo("RRU-3200");
    }

    // ── AC4: Default constructor ───────────────────────────────────────────────

    @Test
    void defaultConstructor_produces_null_fields() {
        DeviceTag tag = new DeviceTag();
        assertThat(tag.getKey()).isNull();
        assertThat(tag.getValue()).isNull();
    }

    // ── AC5: equals / hashCode ─────────────────────────────────────────────────

    @Test
    void equals_on_same_key_and_value() {
        DeviceTag a = new DeviceTag("site", "MH-Tower-04");
        DeviceTag b = new DeviceTag("site", "MH-Tower-04");
        assertThat(a).isEqualTo(b);
        assertThat(a.hashCode()).isEqualTo(b.hashCode());
    }

    @Test
    void notEquals_when_key_differs() {
        DeviceTag a = new DeviceTag("site",   "MH-Tower-04");
        DeviceTag b = new DeviceTag("circle", "MH-Tower-04");
        assertThat(a).isNotEqualTo(b);
    }
}
