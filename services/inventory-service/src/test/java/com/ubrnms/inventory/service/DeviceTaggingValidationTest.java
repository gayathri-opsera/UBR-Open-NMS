package com.ubrnms.inventory.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ubrnms.inventory.model.Device;
import com.ubrnms.inventory.model.DeviceTag;
import com.ubrnms.inventory.repository.BirthCertificateRepository;
import com.ubrnms.inventory.repository.DeviceRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.kafka.core.KafkaTemplate;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * Unit tests for WO-018: taggingIncomplete field lifecycle.
 *
 * <p>Covers four scenarios:
 * <ol>
 *   <li>Device created with no tags → taggingIncomplete=true</li>
 *   <li>Device created with only a non-location tag (type:CPE) → taggingIncomplete=true</li>
 *   <li>Device created with a location tag (city:Mumbai) → taggingIncomplete=false</li>
 *   <li>Removing the last location tag via updateTags → transitions taggingIncomplete back to true</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
class DeviceTaggingValidationTest {

    @Mock private DeviceRepository deviceRepo;
    @Mock private BirthCertificateRepository bcRepo;
    @Mock private KafkaTemplate<String, String> kafkaTemplate;

    @InjectMocks
    private InventoryService svc;

    private final ObjectMapper objectMapper = new ObjectMapper()
            .findAndRegisterModules();

    @BeforeEach
    void injectFields() throws Exception {
        var mapperField = InventoryService.class.getDeclaredField("objectMapper");
        mapperField.setAccessible(true);
        mapperField.set(svc, objectMapper);

        var auditField = InventoryService.class.getDeclaredField("auditTopic");
        auditField.setAccessible(true);
        auditField.set(svc, "audit-events");

        var syncField = InventoryService.class.getDeclaredField("inventorySyncTopic");
        syncField.setAccessible(true);
        syncField.set(svc, "inventory-sync");

        // createDevice and updateTags both call deviceRepo.save — return the argument unchanged.
        when(deviceRepo.save(any(Device.class))).thenAnswer(inv -> inv.getArgument(0));
    }

    // ── Test 1: no tags → taggingIncomplete=true ─────────────────────────────

    @Test
    void createDevice_noTags_taggingIncomplete_isTrue() {
        Device device = new Device();
        device.setSerialNumber("SN-NOTAG");
        device.setDeviceType("BTS");
        // tags list is null/empty by default

        Device result = svc.createDevice(device);

        assertThat(result.isTaggingIncomplete())
                .as("Device with no tags must have taggingIncomplete=true")
                .isTrue();
    }

    // ── Test 2: only non-location tag (type:CPE) → taggingIncomplete=true ────

    @Test
    void createDevice_onlyTypeTag_taggingIncomplete_isTrue() {
        Device device = new Device();
        device.setSerialNumber("SN-TYPETAG");
        device.setDeviceType("CPE");
        device.setTags(List.of(new DeviceTag("type", "CPE")));

        Device result = svc.createDevice(device);

        assertThat(result.isTaggingIncomplete())
                .as("Device with only type:CPE tag must still have taggingIncomplete=true — 'type' is not a location key")
                .isTrue();
    }

    // ── Test 3: city:Mumbai tag → taggingIncomplete=false ────────────────────

    @Test
    void createDevice_withCityTag_taggingIncomplete_isFalse() {
        Device device = new Device();
        device.setSerialNumber("SN-CITYTAG");
        device.setDeviceType("BTS");
        device.setTags(List.of(
                new DeviceTag("type", "BTS"),
                new DeviceTag("city", "Mumbai")
        ));

        Device result = svc.createDevice(device);

        assertThat(result.isTaggingIncomplete())
                .as("Device with city:Mumbai tag must have taggingIncomplete=false")
                .isFalse();
    }

    // ── Test 4: removing last location tag → transitions back to taggingIncomplete=true ──

    @Test
    void updateTags_removeLastLocationTag_taggingIncomplete_transitionsToTrue() {
        // Start: device currently has city:Mumbai (taggingIncomplete=false)
        Device existing = new Device();
        existing.setId("dev-001");
        existing.setSerialNumber("SN-REMOVETAG");
        existing.setDeviceType("BTS");
        existing.setTags(List.of(new DeviceTag("city", "Mumbai")));
        existing.setTaggingIncomplete(false);

        when(deviceRepo.findById("dev-001")).thenReturn(Optional.of(existing));

        // Apply an update that removes the city tag, leaving only type:BTS
        List<DeviceTag> newTags = List.of(new DeviceTag("type", "BTS"));
        Device result = svc.updateTags("dev-001", newTags);

        assertThat(result.isTaggingIncomplete())
                .as("After removing the last location tag the device must transition to taggingIncomplete=true")
                .isTrue();
    }
}
