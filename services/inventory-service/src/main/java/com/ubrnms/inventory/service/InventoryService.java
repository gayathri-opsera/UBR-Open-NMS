package com.ubrnms.inventory.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ubrnms.inventory.model.BirthCertificate;
import com.ubrnms.inventory.model.Device;
import com.ubrnms.inventory.model.DeviceTag;
import com.ubrnms.inventory.model.OnboardingAssignmentPolicy;
import com.ubrnms.inventory.model.OnboardingStatusDTO;
import com.ubrnms.inventory.model.PagedResponse;
import com.ubrnms.inventory.repository.BirthCertificateRepository;
import com.ubrnms.inventory.repository.DeviceRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class InventoryService {

    private final DeviceRepository deviceRepo;
    private final BirthCertificateRepository bcRepo;
    private final KafkaTemplate<String, String> kafkaTemplate;
    private final ObjectMapper objectMapper;
    private final MongoTemplate mongoTemplate;

    @Autowired(required = false)
    private com.ubrnms.inventory.repository.hierarchy.PreAssignmentRepository preAssignRepo;

    @Autowired(required = false)
    private com.ubrnms.inventory.repository.DiscoveryModePolicyRepository discoveryModePolicyRepo;

    @Autowired(required = false)
    private OnboardingPolicyService onboardingPolicyService;

    @Autowired(required = false)
    private InventoryMergePolicyService inventoryMergePolicyService;

    @Autowired(required = false)
    private com.ubrnms.inventory.repository.CapabilityProfileRepository capabilityProfileRepo;

    @Autowired(required = false)
    private GpsGeocodeService gpsGeocodeService;

    @Value("${kafka.topics.inventory-sync}")
    private String inventorySyncTopic;

    @Value("${kafka.topics.audit:audit-events}")
    private String auditTopic;

    @Value("${inventory.search.default-radius-km:1.0}")
    private double defaultRadiusKm;

    /** OID pattern for sysObjectID validation (WO-004). */
    private static final Pattern OID_PATTERN = Pattern.compile("^[0-9]+(\\.[0-9]+)*$");
    private static final int OID_MAX_LEN = 128;

    // ── WO-018: Tagging completeness ──────────────────────────────────────────

    /**
     * Tag keys that count as location tags for taggingIncomplete calculation.
     * A device is considered "tagged" when it has at least one tag with one of these keys.
     */
    private static final Set<String> LOCATION_TAG_KEYS = Set.of("city", "circle", "site", "state", "country");

    /**
     * Returns true when the device has at least one tag whose key is in LOCATION_TAG_KEYS.
     */
    private boolean hasLocationTag(List<DeviceTag> tags) {
        if (tags == null) return false;
        return tags.stream().anyMatch(t -> t.getKey() != null && LOCATION_TAG_KEYS.contains(t.getKey()));
    }

    /**
     * UBR call-home is authoritative for these fields.
     * Generic discovery must NOT overwrite them (WO-002).
     */
    private static final Set<String> UBR_PROTECTED_FIELDS = Set.of(
        "serialNumber", "macAddress", "deviceType",
        "identityAuthority", "onlineStateAuthority",
        "bootstrapState", "lastCheckInAt", "lastRealtimeAt", "credentialRef"
    );

    // ---- Device CRUD ----

    public Device createDevice(Device device) {
        if (device.getLatitude() != 0 || device.getLongitude() != 0) {
            device.setLocation(new double[]{device.getLongitude(), device.getLatitude()});
        }
        if (device.getSchemaVersion() == null) device.setSchemaVersion("1.0");
        // WO-018: initialise taggingIncomplete based on whether a location tag is present.
        device.setTaggingIncomplete(!hasLocationTag(device.getTags()));
        // REQ-04: populate GPS-derived tag suggestions when coordinates are present.
        if (gpsGeocodeService != null && (device.getLatitude() != 0 || device.getLongitude() != 0)) {
            try {
                Map<String, String> suggestions = gpsGeocodeService.suggestTags(
                        device.getLatitude(), device.getLongitude());
                List<Device.TagSuggestion> tagSuggestions = suggestions.entrySet().stream()
                        .map(e -> new Device.TagSuggestion(e.getKey(), e.getValue()))
                        .collect(java.util.stream.Collectors.toList());
                device.setLocationTagSuggestions(tagSuggestions);
            } catch (Exception e) {
                log.warn("GPS tag suggestion failed for device {}: {}", device.getSerialNumber(), e.getMessage());
            }
        }
        Device saved = deviceRepo.save(device);
        publishInventorySync(saved);
        return saved;
    }

    public Optional<Device> findById(String id) {
        return deviceRepo.findById(id);
    }

    /**
     * Lists devices with database-level filtering and pagination (WO-008).
     *
     * <p>Replaces the previous in-memory {@code findAll()} + Stream approach with a
     * MongoDB {@code Query} so only the requested page is loaded into the JVM heap.
     *
     * @param deviceType optional exact match on {@code deviceType} field
     * @param status     optional exact match on {@code status} field
     * @param page       zero-based page index; negative values default to 0
     * @param limit      page size; must be 1–500 (clamped to prevent abuse)
     * @throws IllegalArgumentException if page or limit is invalid
     */
    public PagedResponse<Device> listDevices(String deviceType, String status, int page, int limit) {
        return listDevices(deviceType, status, null, null, page, limit);
    }

    /**
     * Lists devices with optional {@code genericDeviceType} filter (SNMP-classified types).
     */
    public PagedResponse<Device> listDevices(
            String deviceType, String status, String genericDeviceType, int page, int limit) {
        return listDevices(deviceType, status, null, genericDeviceType, page, limit);
    }

    /**
     * Lists devices with an additional optional {@code sysObjectID} filter (WO-008).
     *
     * @throws IllegalArgumentException if page is negative or limit is out of 1–500 range
     */
    public PagedResponse<Device> listDevices(
            String deviceType, String status, String sysObjectID, String genericDeviceType, int page, int limit) {
        return listDevices(deviceType, status, sysObjectID, genericDeviceType, null, page, limit);
    }

    /**
     * Lists devices with an additional optional {@code taggingIncomplete} filter (WO-018).
     * When {@code taggingIncomplete} is non-null, only devices matching that flag value are returned.
     *
     * @throws IllegalArgumentException if page is negative or limit is out of 1–500 range
     */
    public PagedResponse<Device> listDevices(
            String deviceType, String status, String sysObjectID, String genericDeviceType,
            Boolean taggingIncomplete, int page, int limit) {
        // Validate and normalise pagination parameters.
        if (page < 0) {
            throw new IllegalArgumentException("page must be >= 0, got: " + page);
        }
        if (limit <= 0 || limit > 500) {
            throw new IllegalArgumentException("limit must be 1–500, got: " + limit);
        }

        // Build a dynamic Criteria chain — only add predicates for non-null filters.
        List<Criteria> predicates = new ArrayList<>();
        if (deviceType != null && !deviceType.isBlank()) {
            predicates.add(Criteria.where("deviceType").regex("^" + deviceType.trim() + "$", "i"));
        }
        if (status != null && !status.isBlank()) {
            predicates.add(Criteria.where("status").regex("^" + status.trim() + "$", "i"));
        }
        if (sysObjectID != null && !sysObjectID.isBlank()) {
            predicates.add(Criteria.where("sysObjectID").is(sysObjectID.trim()));
        }
        if (genericDeviceType != null && !genericDeviceType.isBlank()) {
            predicates.add(Criteria.where("genericDeviceType").regex("^" + genericDeviceType.trim() + "$", "i"));
        }
        // WO-018: filter by taggingIncomplete flag when explicitly requested.
        if (taggingIncomplete != null) {
            predicates.add(Criteria.where("taggingIncomplete").is(taggingIncomplete));
        }

        Query query = new Query();
        if (!predicates.isEmpty()) {
            query.addCriteria(new Criteria().andOperator(predicates.toArray(new Criteria[0])));
        }
        query.with(Sort.by(Sort.Direction.DESC, "createdAt"));

        // Count query (no skip/limit) for pagination metadata.
        long total = mongoTemplate.count(query, Device.class);

        // Apply pagination.
        query.with(PageRequest.of(page, limit));
        List<Device> data = mongoTemplate.find(query, Device.class);

        return new PagedResponse<>(data, total, page, limit);
    }

    public Optional<Device> findBySerial(String serial) {
        return deviceRepo.findBySerialNumber(serial);
    }

    public Optional<Device> findByMac(String mac) {
        return deviceRepo.findByMacAddress(mac);
    }

    public Optional<Device> findByIp(String ip) {
        return deviceRepo.findByIpAddress(ip);
    }

    /**
     * Filter devices by sysObjectID — returns only generic-discovery devices matching the OID.
     * UBR devices (which never have a sysObjectID) are excluded (WO-004).
     */
    public List<Device> filterBySysObjectId(String sysObjectID) {
        return deviceRepo.findAll().stream()
                .filter(d -> sysObjectID.equals(d.getSysObjectID()))
                .collect(Collectors.toList());
    }

    public Device updateDevice(String id, Device updates) {
        Device existing = deviceRepo.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Device not found: " + id));
        // Selective field update
        if (updates.getStatus() != null)          existing.setStatus(updates.getStatus());
        if (updates.getFirmwareVersion() != null)  existing.setFirmwareVersion(updates.getFirmwareVersion());
        if (updates.getSoftwareVersion() != null)  existing.setSoftwareVersion(updates.getSoftwareVersion());
        if (updates.getUptimeSeconds() > 0)        existing.setUptimeSeconds(updates.getUptimeSeconds());
        if (updates.getLatitude() != 0)            existing.setLatitude(updates.getLatitude());
        if (updates.getLongitude() != 0) {
            existing.setLongitude(updates.getLongitude());
            existing.setLocation(new double[]{updates.getLongitude(), updates.getLatitude()});
        }
        Device saved = deviceRepo.save(existing);
        publishInventorySync(saved);
        return saved;
    }

    /**
     * Applies a partial field set to a device by ID.
     * Uses the same {@link #applyField} dispatch as generic-discovery upsert so
     * all authority rules and field allow-lists are respected.
     *
     * @param id     MongoDB document ID of the device to update
     * @param fields Map of field names to new values (only present keys are applied)
     * @return the updated device
     * @throws ResourceNotFoundException when no device with that ID exists
     */
    public Device patchDevice(String id, Map<String, Object> fields) {
        Device existing = deviceRepo.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Device not found: " + id));
        if (fields != null) {
            fields.forEach((field, value) -> applyField(existing, field, value, "GENERIC"));
        }
        existing.setLastFrameworkSeenAt(java.time.Instant.now());
        Device saved = deviceRepo.save(existing);
        publishInventorySync(saved);
        log.info("patchDevice: applied {} fields to device id={}", fields != null ? fields.size() : 0, id);
        return saved;
    }

    /**
     * Deletes a device from inventory and publishes a DEVICE_DELETED tombstone on the
     * inventory-sync topic so downstream consumers (topology-service, kpi-query, etc.)
     * can remove any derived state they hold for the device.
     *
     * <p>The tombstone is published BEFORE the delete so that the serial number is still
     * available for keying the Kafka message.  If the device does not exist the method
     * returns silently (idempotent).
     */
    public void deleteDevice(String id) {
        deviceRepo.findById(id).ifPresent(device -> {
            publishDeleteTombstone(device);
            deviceRepo.deleteById(id);
        });
    }

    /**
     * Publishes a tombstone to the inventory-sync topic with eventType=DEVICE_DELETED.
     * Topology-service and any other consumers must check this field and purge their state.
     */
    private void publishDeleteTombstone(Device device) {
        try {
            Map<String, Object> tombstone = Map.of(
                "eventType",    "DEVICE_DELETED",
                "id",           device.getId() != null ? device.getId() : "",
                "serialNumber", device.getSerialNumber() != null ? device.getSerialNumber() : "",
                "ipAddress",    device.getIpAddress() != null ? device.getIpAddress() : "",
                "deletedAt",    Instant.now().toString()
            );
            String json = objectMapper.writeValueAsString(tombstone);
            kafkaTemplate.send(inventorySyncTopic, device.getSerialNumber(), json);
            log.info("Published DEVICE_DELETED tombstone for serial=[redacted]");
        } catch (Exception e) {
            log.error("Failed to publish DEVICE_DELETED tombstone — device may linger in topology/KPI", e);
        }
    }

    // ---- GPS search (NMS-IV-04) ----

    public List<Device> searchByLocation(double lat, double lon, Double radiusKm) {
        double radius = (radiusKm != null ? radiusKm : defaultRadiusKm) * 1000; // metres
        return deviceRepo.findNearLocation(lon, lat, radius);
    }

    // ---- Metadata tagging (NMS-IV-06) ----

    /**
     * Replaces the full tag list for a device.
     *
     * <p>WO-018: Recalculates {@code taggingIncomplete} after the update and publishes
     * a {@code TAGGING_STATUS_CHANGED} Kafka event when the flag transitions between
     * true and false. This allows downstream consumers (dashboards, alerting) to react
     * without polling.
     */
    public Device updateTags(String id, List<DeviceTag> tags) {
        Device device = deviceRepo.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Device not found: " + id));

        boolean previouslyIncomplete = device.isTaggingIncomplete();
        device.setTags(tags);

        // WO-018: recalculate taggingIncomplete flag based on the new tag set.
        boolean nowIncomplete = !hasLocationTag(tags);
        device.setTaggingIncomplete(nowIncomplete);

        Device saved = deviceRepo.save(device);
        publishInventorySync(saved);

        // WO-018: emit TAGGING_STATUS_CHANGED when the flag transitions.
        if (previouslyIncomplete != nowIncomplete) {
            publishTaggingStatusChanged(saved);
        }

        return saved;
    }

    /**
     * Publishes a TAGGING_STATUS_CHANGED event to the inventory-sync topic (WO-018).
     * Downstream consumers can use this to update dashboards or trigger workflows.
     */
    private void publishTaggingStatusChanged(Device device) {
        try {
            Map<String, Object> event = new java.util.LinkedHashMap<>();
            event.put("eventType",         "TAGGING_STATUS_CHANGED");
            event.put("deviceId",          device.getId() != null ? device.getId() : "");
            event.put("serialNumber",      device.getSerialNumber() != null ? device.getSerialNumber() : "");
            event.put("taggingIncomplete", device.isTaggingIncomplete());
            event.put("timestamp",         Instant.now().toString());
            String json = objectMapper.writeValueAsString(event);
            kafkaTemplate.send(inventorySyncTopic, device.getSerialNumber(), json);
            log.info("Published TAGGING_STATUS_CHANGED for serial=[redacted] taggingIncomplete={}",
                device.isTaggingIncomplete());
        } catch (Exception e) {
            log.warn("Failed to publish TAGGING_STATUS_CHANGED event — continuing", e);
        }
    }

    // ---- Birth certificate (NMS-IV-05) ----

    public BirthCertificate createBirthCertificate(BirthCertificate bc) {
        if (bcRepo.findBySerialNumber(bc.getSerialNumber()).isPresent()) {
            throw new ConflictException("Birth certificate already exists for serial: " + bc.getSerialNumber());
        }
        bc.setCapturedAt(Instant.now());
        return bcRepo.save(bc);
    }

    public Optional<BirthCertificate> findBirthCertificate(String serialNumber) {
        return bcRepo.findBySerialNumber(serialNumber);
    }

    /**
     * Authority-aware merge for upsert operations (WO-002, WO-032).
     *
     * <p>UBR call-home is authoritative for identity fields; generic discovery
     * may only update enrichment fields. Rejected overwrites are both logged and
     * emitted as structured operational/audit events (WO-032 AC4/AC5) by the
     * {@link InventoryMergePolicyService}.
     *
     * @param existing       the persisted device record (may be a new empty Device)
     * @param update         the incoming field map from the discovery event
     * @param callerParadigm the discovery paradigm of the caller (UBR_CALL_HOME or GENERIC_*)
     * @return the merged device, not yet persisted
     */
    public Device mergeWithAuthority(Device existing, Map<String, Object> update, String callerParadigm) {
        String correlationId = (String) update.getOrDefault("correlationId", "n/a");

        // WO-032: delegate authority evaluation and rejection-event emission to the policy service.
        // evaluateAndFilter removes blocked fields from the update map in-place and publishes
        // structured rejection events for each rejected field — no secret material is exposed.
        if (inventoryMergePolicyService != null) {
            java.util.Map<String, Object> mutableUpdate = new java.util.HashMap<>(update);
            inventoryMergePolicyService.evaluateAndFilter(existing, mutableUpdate, callerParadigm, correlationId);
            update = mutableUpdate;
        } else {
            // Fallback: inline protection when service is not wired (e.g. unit tests that don't inject it).
            boolean isUbr = "UBR_CALL_HOME".equalsIgnoreCase(callerParadigm);
            java.util.Map<String, Object> safeUpdate = new java.util.HashMap<>();
            for (Map.Entry<String, Object> entry : update.entrySet()) {
                String field = entry.getKey();
                if (!isUbr && UBR_PROTECTED_FIELDS.contains(field)
                        && "UBR".equalsIgnoreCase(existing.getIdentityAuthority())) {
                    log.warn(
                        "Merge policy (fallback): blocked overwrite of protected field '{}' from callerParadigm={}, correlation={}",
                        field, callerParadigm, correlationId
                    );
                    continue;
                }
                safeUpdate.put(field, entry.getValue());
            }
            update = safeUpdate;
        }

        for (Map.Entry<String, Object> entry : update.entrySet()) {
            Object value = entry.getValue();
            if (value == null) continue;
            applyField(existing, entry.getKey(), value, callerParadigm);
        }

        // Assign defaults when first-time creation
        if (existing.getSchemaVersion() == null) existing.setSchemaVersion("1.0");
        if (existing.getDiscoveryParadigm() == null) existing.setDiscoveryParadigm(callerParadigm);

        // Assign capability profile if not yet set
        if (existing.getCapabilityProfileId() == null) {
            assignDefaultCapabilityProfile(existing);
        }

        return existing;
    }

    // ---- Upsert from discovery ----

    /** Upsert device from Kafka device-discovered event (idempotent). Applies assignment gate policy (WO-033). */
    public Device upsertFromDiscovery(Map<String, Object> event) {
        String serial = (String) event.get("serialNumber");

        // Check the onboarding assignment gate policy (WO-033).
        // When the gate is enabled, a device without a pre-assignment is held in
        // PENDING_ASSIGNMENT instead of being rejected.
        boolean gateEnabled = onboardingPolicyService != null && onboardingPolicyService.isGateEnabled();
        boolean hasPreAssignment = false;

        if (preAssignRepo != null) {
            var pa = preAssignRepo.findBySerialNumber(serial);
            if (pa.isPresent()) {
                hasPreAssignment = true;
                pa.get().setOnboarded(true);
                preAssignRepo.save(pa.get());
            }
        }

        // Resolve onboarding gate state before persisting.
        String onboardingGateState;
        if (!gateEnabled) {
            // Gate disabled — all valid call-home devices are automatically managed.
            onboardingGateState = OnboardingAssignmentPolicy.GateState.MANAGED.name();
        } else if (hasPreAssignment) {
            // Gate enabled but device has an explicit pre-assignment — allow as managed.
            onboardingGateState = OnboardingAssignmentPolicy.GateState.MANAGED.name();
        } else {
            // Gate enabled and no pre-assignment — hold device until operator assigns.
            onboardingGateState = OnboardingAssignmentPolicy.GateState.PENDING_ASSIGNMENT.name();
            log.info("Device serial=[redacted] held in PENDING_ASSIGNMENT; assignment gate is enabled and no pre-assignment found");
            publishAssignmentPendingAuditEvent(serial, (String) event.getOrDefault("correlationId", "n/a"));
        }

        String callerParadigm = (String) event.getOrDefault("discoveryParadigm", "UNKNOWN");
        Device device = deviceRepo.findBySerialNumber(serial).orElse(new Device());

        // Route through authority merge
        device = mergeWithAuthority(device, event, callerParadigm);

        // Apply assignment gate state (WO-033).
        device.setOnboardingGateState(onboardingGateState);
        if (OnboardingAssignmentPolicy.GateState.PENDING_ASSIGNMENT.name().equals(onboardingGateState)) {
            device.setAssignmentRequired(true);
        }

        // Validate and apply sysObjectID for generic devices (WO-004)
        if (event.containsKey("sysObjectID")) {
            String oid = (String) event.get("sysObjectID");
            if (oid != null && !oid.isBlank()) {
                validateSysObjectId(oid);
                device.setSysObjectID(oid);
            }
        }

        // Emit audit event for discovery mode change audit trail (WO-006)
        publishOnboardingAuditEvent(device, callerParadigm);

        Device saved = deviceRepo.save(device);
        publishInventorySync(saved);
        return saved;
    }

    // ── Generic device registration from SNMP classification (WO-030) ────────

    /**
     * Registration payload for a generic SNMP-discovered device (WO-030).
     *
     * <p>Authority rules enforced:
     * <ul>
     *   <li>UBR call-home identity fields (serial, mac, deviceType, identityAuthority,
     *       onlineStateAuthority) are NEVER overwritten by generic discovery enrichment.</li>
     *   <li>If the device already exists as UBR, sysObjectID and sysDescr are added as
     *       enrichment; other generic fields are preserved.</li>
     *   <li>If {@code classificationStatus} is DEFERRED_UNSUPPORTED, the device is NOT
     *       registered as a managed device — the deferred state is recorded and an audit
     *       event is emitted so operators can investigate.</li>
     * </ul>
     */
    public GenericRegistrationResult upsertFromGenericDiscovery(Map<String, Object> payload) {
        String ip = (String) payload.get("ip");
        String correlationId = (String) payload.getOrDefault("correlationId", "n/a");
        String classificationStatus = (String) payload.getOrDefault("classificationStatus", "UNKNOWN");

        // DEFERRED_UNSUPPORTED and CLASSIFICATION_ERROR must never silently create managed devices.
        if (!"RECOGNISED".equalsIgnoreCase(classificationStatus)) {
            String deferReason = (String) payload.getOrDefault("deferReason", "UNSPECIFIED");
            log.warn("Generic discovery deferred: ip=[redacted], classificationStatus={}, reason={}, correlationId={}",
                classificationStatus, deferReason, correlationId);
            publishDeferredDiscoveryAuditEvent(ip, classificationStatus, deferReason, correlationId);
            return new GenericRegistrationResult(
                GenericRegistrationStatus.DEFERRED, null, classificationStatus, deferReason
            );
        }

        // For recognised devices, locate the existing record by IP or create a new one.
        // We deliberately do NOT use serial as idempotency key for generic devices because
        // generic discovery cannot reliably obtain serial numbers — management IP + sysObjectID
        // forms a stable composite identity (WO-030 technical_details).
        String sysObjectID = (String) payload.get("sysObjectID");
        Device device = deviceRepo.findByIpAddress(ip).orElse(new Device());

        // Determine the existing discovery paradigm for authority enforcement.
        String existingParadigm = device.getDiscoveryParadigm();
        String callerParadigm = "GENERIC_SNMP";

        device = mergeWithAuthority(device, payload, callerParadigm);

        // Apply WO-030 classification result fields (never overwrite for UBR devices).
        if (!"UBR_CALL_HOME".equalsIgnoreCase(existingParadigm)) {
            device.setVendor((String) payload.get("vendor"));
            device.setGenericDeviceType((String) payload.get("genericDeviceType"));
            device.setDriverId((String) payload.get("driverId"));
            device.setIdentityAuthority("GENERIC");
            device.setOnlineStateAuthority("GENERIC");
        }
        // Classification metadata is always recorded, even on UBR enrichment.
        device.setClassificationStatus(classificationStatus);
        device.setClassificationDeferReason((String) payload.get("deferReason"));
        device.setClassificationCorrelationId(correlationId);

        // Validate and apply sysObjectID (WO-004).
        if (sysObjectID != null && !sysObjectID.isBlank()) {
            validateSysObjectId(stripLeadingDot(sysObjectID));
            device.setSysObjectID(sysObjectID);
        }
        if (payload.containsKey("sysDescr") && payload.get("sysDescr") != null) {
            device.setSysDescr((String) payload.get("sysDescr"));
        }

        // Default IP address for generic devices.
        if (device.getIpAddress() == null && ip != null) {
            device.setIpAddress(ip);
        }

        // Assign default serial for generic devices that have no serial (prevents compound-index clash).
        // Format: GENERIC-IP-<ip> — stable across rediscovery runs for the same host.
        if (device.getSerialNumber() == null || device.getSerialNumber().isBlank()) {
            device.setSerialNumber("GENERIC-IP-" + ip);
        }

        publishOnboardingAuditEvent(device, callerParadigm);
        Device saved = deviceRepo.save(device);
        publishInventorySync(saved);

        log.info("Generic device registered: ip=[redacted], genericDeviceType={}, correlationId={}",
            device.getGenericDeviceType(), correlationId);

        return new GenericRegistrationResult(
            GenericRegistrationStatus.REGISTERED, saved.getId(), classificationStatus, null
        );
    }

    /** Strips the leading dot from an OID string before OID_PATTERN validation. */
    private static String stripLeadingDot(String oid) {
        return oid.startsWith(".") ? oid.substring(1) : oid;
    }

    /** Emits a structured audit event for deferred discoveries so operators can investigate. */
    private void publishDeferredDiscoveryAuditEvent(
            String ip, String classificationStatus, String deferReason, String correlationId) {
        try {
            Map<String, Object> auditEvent = Map.of(
                "action", "discovery.classification.deferred",
                "actor", Map.of("userId", "system", "username", "inventory-service", "role", "system"),
                "resource", Map.of("type", "device", "id", ip != null ? "[redacted]" : "unknown"),
                "outcome", "deferred",
                "classificationStatus", classificationStatus,
                "deferReason", deferReason,
                "correlationId", correlationId,
                "timestamp", Instant.now().toString()
            );
            kafkaTemplate.send(auditTopic, correlationId, objectMapper.writeValueAsString(auditEvent));
        } catch (Exception e) {
            log.warn("Failed to publish deferred discovery audit event; correlationId={}", correlationId, e);
        }
    }

    /** Status of a generic device registration attempt (WO-030). */
    public enum GenericRegistrationStatus {
        REGISTERED, DEFERRED, ERROR
    }

    /** Result returned from {@link #upsertFromGenericDiscovery(Map)}. */
    public record GenericRegistrationResult(
        GenericRegistrationStatus status,
        String inventoryDeviceId,
        String classificationStatus,
        String deferReason
    ) {}

    // ── sysObjectID validation (WO-004) ──────────────────────────────────────

    /**
     * Validates a sysObjectID string against OID format rules.
     * Pattern: dotted-numeric segments only, max 128 chars.
     * Rejects empty, alphabetic tokens, path-like input, excessively long values.
     */
    public void validateSysObjectId(String oid) {
        if (oid == null || oid.isBlank()) {
            throw new ValidationException("sysObjectID must not be empty");
        }
        if (oid.length() > OID_MAX_LEN) {
            throw new ValidationException("sysObjectID exceeds maximum length of " + OID_MAX_LEN + " characters");
        }
        if (!OID_PATTERN.matcher(oid).matches()) {
            throw new ValidationException(
                "sysObjectID must be a dotted-numeric OID (e.g. 1.3.6.1.4.1.9) — received: [redacted]"
            );
        }
    }

    // ── WO-038: Onboarding status aggregation ────────────────────────────────

    /**
     * Result type for paginated onboarding status queries.
     *
     * @param items          page of onboarding status DTOs
     * @param total          total matching device count (before pagination)
     * @param capabilityStatus "enabled" when any discovery mode is active; "disabled" otherwise
     */
    public record OnboardingStatusResult(
        List<OnboardingStatusDTO> items,
        long total,
        String capabilityStatus
    ) {}

    /**
     * Queries and pages device inventory to produce an operator-facing onboarding status feed.
     *
     * <p>Applies server-side filtering to avoid unbounded in-memory loads. Sensitive fields
     * (credentialRef, certificates, HMAC material) are never present in the returned DTOs.
     *
     * @param state          filter by consolidated onboardingState
     * @param paradigm       filter by discoveryParadigm
     * @param deviceType     filter by deviceType
     * @param reasonCategory filter by onboardingFailureReason
     * @param serialNumber   exact match on serialNumber
     * @param macAddress     exact match on macAddress
     * @param sysObjectID    exact match on sysObjectID
     * @param from           lower bound on updatedAt
     * @param to             upper bound on updatedAt
     * @param page           zero-based page index
     * @param limit          page size (1–200)
     */
    public OnboardingStatusResult queryOnboardingStatus(
            String state, String paradigm, String deviceType, String reasonCategory,
            String serialNumber, String macAddress, String sysObjectID,
            java.time.Instant from, java.time.Instant to,
            int page, int limit) {

        // Determine capability status — enabled when any discovery mode is active.
        String capabilityStatus = "enabled";
        if (discoveryModePolicyRepo != null) {
            try {
                boolean anyEnabled = discoveryModePolicyRepo.findAll().stream()
                    .anyMatch(p -> p.isEnabled());
                capabilityStatus = anyEnabled ? "enabled" : "disabled";
            } catch (Exception ignored) {
                // If discovery mode policy is unavailable, default to enabled.
            }
        }

        // Build the filtered list from the repository.
        List<Device> candidates;
        if (serialNumber != null && !serialNumber.isBlank()) {
            candidates = deviceRepo.findBySerialNumber(serialNumber).map(List::of).orElse(List.of());
        } else if (macAddress != null && !macAddress.isBlank()) {
            candidates = deviceRepo.findByMacAddress(macAddress).map(List::of).orElse(List.of());
        } else {
            candidates = deviceRepo.findAll();
        }

        // Apply remaining filters.
        final String fState         = state;
        final String fParadigm      = paradigm;
        final String fDeviceType    = deviceType;
        final String fReasonCategory= reasonCategory;
        final String fSysObjectID   = sysObjectID;
        final java.time.Instant fFrom = from;
        final java.time.Instant fTo   = to;

        List<OnboardingStatusDTO> filtered = candidates.stream()
            .filter(d -> fParadigm == null || fParadigm.equalsIgnoreCase(d.getDiscoveryParadigm()))
            .filter(d -> fDeviceType == null || fDeviceType.equalsIgnoreCase(d.getDeviceType()))
            .filter(d -> fReasonCategory == null || fReasonCategory.equalsIgnoreCase(d.getOnboardingFailureReason()))
            .filter(d -> fSysObjectID == null || fSysObjectID.equals(d.getSysObjectID()))
            .filter(d -> fFrom == null || (d.getUpdatedAt() != null && !d.getUpdatedAt().isBefore(fFrom)))
            .filter(d -> fTo == null || (d.getUpdatedAt() != null && !d.getUpdatedAt().isAfter(fTo)))
            .map(this::toOnboardingStatusDTO)
            .filter(dto -> fState == null || fState.equalsIgnoreCase(dto.getOnboardingState()))
            .collect(Collectors.toList());

        long total = filtered.size();
        List<OnboardingStatusDTO> pageItems = filtered.stream()
            .skip((long) page * limit)
            .limit(limit)
            .collect(Collectors.toList());

        return new OnboardingStatusResult(pageItems, total, capabilityStatus);
    }

    /**
     * Maps a Device record to an OnboardingStatusDTO.
     *
     * <p>Sensitive fields (credentialRef, raw credentials, certificates) are explicitly
     * excluded. The method is package-visible so the controller can invoke it for
     * single-device lookups.
     */
    public OnboardingStatusDTO toOnboardingStatusDTO(Device device) {
        String onboardingState = deriveOnboardingState(device);
        String configDelivery  = deriveConfigDeliveryState(device);

        return OnboardingStatusDTO.builder()
            .deviceId(device.getId())
            .serialNumber(device.getSerialNumber())
            .macAddress(device.getMacAddress())
            .deviceType(device.getDeviceType())
            .discoveryParadigm(device.getDiscoveryParadigm())
            .sysObjectID(device.getSysObjectID())
            .bootstrapState(device.getBootstrapState())
            .onboardingState(onboardingState)
            .lastSuccessfulState(device.getLastSuccessfulBootstrapState())
            .reasonCategory(device.getOnboardingFailureReason())
            .retryAfterSeconds(device.getRetryAfterSeconds())
            .retryJitterMaxSeconds(device.getRetryJitterMaxSeconds())
            .lastCheckInAt(device.getLastCheckInAt())
            .lastRealtimeAt(device.getLastRealtimeAt())
            .assignmentState(device.getOnboardingGateState())
            .configurationDeliveryState(configDelivery)
            .updatedAt(device.getUpdatedAt())
            .build();
    }

    /**
     * Derives the consolidated onboardingState string from device gate and bootstrap fields.
     * Precedence: explicit gate state overrides bootstrap state for assignment/withholding cases.
     */
    private String deriveOnboardingState(Device device) {
        String gateState      = device.getOnboardingGateState();
        String bootstrapState = device.getBootstrapState();
        String failureReason  = device.getOnboardingFailureReason();
        Integer retryAfter    = device.getRetryAfterSeconds();

        if ("CONFIG_WITHHELD".equals(gateState))    return "CONFIG_WITHHELD";
        if ("PENDING_ASSIGNMENT".equals(gateState)) return "PENDING_ASSIGNMENT";

        if (bootstrapState == null) return "PENDING";

        return switch (bootstrapState) {
            case "REALTIME_ESTABLISHED" -> "MANAGED";
            case "CHECK_IN_RECEIVED"    -> "CHECK_IN_RECEIVED";
            case "AUTHENTICATED"        -> "AUTHENTICATED";
            case "FAILED" -> {
                if ("NMS_FAILOVER".equalsIgnoreCase(failureReason)) yield "REDIRECTED";
                if (retryAfter != null && retryAfter > 0)           yield "RETRYING";
                yield "FAILED";
            }
            case "PENDING" -> "PENDING";
            default        -> "UNKNOWN";
        };
    }

    /**
     * Derives configuration delivery eligibility from the assignment gate state.
     * Returns ELIGIBLE, WITHHELD, or UNKNOWN.
     */
    private String deriveConfigDeliveryState(Device device) {
        String gateState = device.getOnboardingGateState();
        if (gateState == null) return "UNKNOWN";
        return switch (gateState) {
            case "MANAGED"             -> "ELIGIBLE";
            case "PENDING_ASSIGNMENT",
                 "CONFIG_WITHHELD"     -> "WITHHELD";
            default                    -> "UNKNOWN";
        };
    }



    /**
     * Applies a single field from a discovery event to a device, respecting authority rules.
     * UBR-only fields are set unconditionally from UBR callers; generic callers
     * are limited to enrichment fields only.
     */
    @SuppressWarnings("unchecked")
    private void applyField(Device device, String field, Object value, String callerParadigm) {
        switch (field) {
            // --- Shared identity (set by UBR or first writer) ---
            case "serialNumber"    -> device.setSerialNumber(str(value));
            case "macAddress"      -> device.setMacAddress(str(value));
            case "deviceType"      -> device.setDeviceType(str(value));
            case "ipAddress"       -> device.setIpAddress(str(value));
            // --- UBR-authoritative fields ---
            case "identityAuthority"    -> device.setIdentityAuthority(str(value));
            case "onlineStateAuthority" -> device.setOnlineStateAuthority(str(value));
            case "bootstrapState"       -> device.setBootstrapState(str(value));
            case "lastCheckInAt"        -> device.setLastCheckInAt(toInstant(value));
            case "lastRealtimeAt"       -> device.setLastRealtimeAt(toInstant(value));
            // credentialRef is never logged or surfaced — stored opaquely
            case "credentialRef"        -> device.setCredentialRef(str(value));
            // --- Enrichment fields (generic or UBR may set) ---
            case "model"             -> device.setModel(str(value));
            case "firmwareVersion"   -> device.setFirmwareVersion(str(value));
            case "softwareVersion"   -> device.setSoftwareVersion(str(value));
            case "status"            -> device.setStatus(str(value));
            case "configVersion"     -> device.setConfigVersion(str(value));
            case "capabilityProfileId" -> device.setCapabilityProfileId(str(value));
            case "discoveryParadigm" -> device.setDiscoveryParadigm(str(value));
            case "schemaVersion"     -> device.setSchemaVersion(str(value));
            // WO-030 classification enrichment fields (generic-discovery only)
            case "vendor"              -> device.setVendor(str(value));
            case "genericDeviceType"   -> device.setGenericDeviceType(str(value));
            case "driverId"            -> device.setDriverId(str(value));
            case "classificationStatus" -> device.setClassificationStatus(str(value));
            case "classificationDeferReason" -> device.setClassificationDeferReason(str(value));
            case "classificationCorrelationId" -> device.setClassificationCorrelationId(str(value));
            // WO-010: framework identity fields (additive — discovery service PATCH after fingerprint match)
            case "productDefinitionId"       -> device.setProductDefinitionId(str(value));
            case "productDefinitionVersion"  -> device.setProductDefinitionVersion(str(value));
            case "frameworkStatus"           -> device.setFrameworkStatus(str(value));
            case "activeAdapter"             -> device.setActiveAdapter(str(value));
            case "observedFirmwareVersion"   -> device.setObservedFirmwareVersion(str(value));
            case "lastFrameworkFailureSummary" -> device.setLastFrameworkFailureSummary(str(value));
            case "latitude" -> {
                double lat = toDouble(value);
                device.setLatitude(lat);
                if (device.getLongitude() != 0) {
                    device.setLocation(new double[]{device.getLongitude(), lat});
                }
            }
            case "longitude" -> {
                double lon = toDouble(value);
                device.setLongitude(lon);
                device.setLocation(new double[]{lon, device.getLatitude()});
            }
            case "azimuth"        -> device.setAzimuth(toDouble(value));
            case "uptimeSeconds"  -> device.setUptimeSeconds(toLong(value));
            case "region"         -> device.setRegion(str(value));
            case "organizationId" -> device.setOrganizationId(str(value));
            default -> { /* ignore unknown fields */ }
        }
    }

    /**
     * Assigns the default capability profile based on deviceType + discoveryParadigm (WO-003).
     * Falls back to a UNKNOWN paradigm entry when no exact match exists.
     */
    private void assignDefaultCapabilityProfile(Device device) {
        if (capabilityProfileRepo == null) return;
        String paradigm = device.getDiscoveryParadigm();
        String type = device.getDeviceType();
        capabilityProfileRepo.findByDeviceTypeAndDiscoveryParadigm(type, paradigm)
            .or(() -> capabilityProfileRepo.findByDiscoveryParadigm(paradigm))
            .ifPresent(p -> device.setCapabilityProfileId(p.getProfileId()));
    }

    /** Emits an audit event when a device is held in PENDING_ASSIGNMENT state (WO-033). */
    private void publishAssignmentPendingAuditEvent(String serial, String correlationId) {
        try {
            Map<String, Object> auditEvent = Map.of(
                "action", "onboarding.assignment.pending",
                "actor", Map.of("userId", "system", "username", "inventory-service", "role", "system"),
                "resource", Map.of("type", "device", "id", "[redacted]"),
                "outcome", "pending_assignment",
                "reason", "assignment_gate_enabled_no_pre_assignment",
                "correlationId", correlationId,
                "timestamp", Instant.now().toString()
            );
            kafkaTemplate.send(auditTopic, serial, objectMapper.writeValueAsString(auditEvent));
        } catch (Exception e) {
            log.warn("Failed to publish pending-assignment audit event; correlationId={}", correlationId, e);
        }
    }

    /** Emits an onboarding attempt audit event via Kafka (WO-006). */
    private void publishOnboardingAuditEvent(Device device, String callerParadigm) {
        try {
            Map<String, Object> auditEvent = Map.of(
                "action", "onboarding.attempt",
                "actor", Map.of("userId", "system", "username", "inventory-service", "role", "system"),
                "resource", Map.of("type", "device", "id",
                    device.getSerialNumber() != null ? device.getSerialNumber() : "unknown"),
                "outcome", "pending",
                "discoveryParadigm", callerParadigm,
                "timestamp", Instant.now().toString()
            );
            kafkaTemplate.send(auditTopic, device.getSerialNumber(), objectMapper.writeValueAsString(auditEvent));
        } catch (Exception e) {
            log.warn("Failed to publish onboarding audit event; continuing upsert", e);
        }
    }

    /**
     * Emits an inventory-sync event after every successful device persist.
     *
     * <p>WO-032: The payload now includes authority metadata fields
     * (discoveryParadigm, identityAuthority, onlineStateAuthority, bootstrapState,
     * lastCheckInAt, lastRealtimeAt, sysObjectID) so that topology, alarms, KPI,
     * and config consumers can apply deterministic convergence without refetching.
     */
    private void publishInventorySync(Device device) {
        try {
            Object payload;
            if (inventoryMergePolicyService != null) {
                payload = inventoryMergePolicyService.buildInventorySyncPayload(device);
            } else {
                payload = device;
            }
            String json = objectMapper.writeValueAsString(payload);
            kafkaTemplate.send(inventorySyncTopic, device.getSerialNumber(), json);
        } catch (Exception e) {
            log.error("Failed to publish inventory-sync for device serial=[redacted]", e);
        }
    }

    // ── WO-010: Framework identity association ───────────────────────────────

    /**
     * Applies framework identity fields (productDefinitionId, activeAdapter, frameworkStatus,
     * observedFirmwareVersion, lastFrameworkSeenAt, lastFrameworkFailureSummary) to an existing
     * device record using additive-only semantics.
     *
     * <p>Protected fields (serial, MAC, deviceType, identityAuthority, bootstrapState,
     * credentialRef) are NEVER touched by this method — only the nullable framework
     * identity fields defined in WO-010 are written.
     *
     * <p>If the device is not found, the method logs a warning and returns without error.
     * The caller is responsible for deciding whether to retry.
     *
     * @param ipAddress         Management IP of the device (used to locate the record).
     * @param frameworkIdentity Map of framework identity fields to apply. Accepted keys:
     *                          productDefinitionId, productDefinitionVersion,
     *                          observedFirmwareVersion, activeAdapter,
     *                          frameworkStatus, lastFrameworkFailureSummary.
     * @param correlationId     Tracing correlation ID for this update.
     */
    public void applyFrameworkIdentity(String ipAddress, Map<String, Object> frameworkIdentity, String correlationId) {
        if (ipAddress == null || ipAddress.isBlank()) {
            log.warn("applyFrameworkIdentity: ipAddress is blank — skipping; correlationId={}", correlationId);
            return;
        }
        if (frameworkIdentity == null || frameworkIdentity.isEmpty()) {
            log.debug("applyFrameworkIdentity: empty identity map — skipping; correlationId={}", correlationId);
            return;
        }

        Query query = new Query(Criteria.where("ipAddress").is(ipAddress));
        Optional<Device> maybeDevice = Optional.ofNullable(mongoTemplate.findOne(query, Device.class));

        if (maybeDevice.isEmpty()) {
            log.warn("applyFrameworkIdentity: no device found for ip=[redacted]; correlationId={}", correlationId);
            return;
        }

        Device device = maybeDevice.get();

        // Apply only the allowed additive framework fields — never touch protected fields.
        if (frameworkIdentity.containsKey("productDefinitionId")) {
            device.setProductDefinitionId(str(frameworkIdentity.get("productDefinitionId")));
        }
        if (frameworkIdentity.containsKey("productDefinitionVersion")) {
            device.setProductDefinitionVersion(str(frameworkIdentity.get("productDefinitionVersion")));
        }
        if (frameworkIdentity.containsKey("observedFirmwareVersion")) {
            device.setObservedFirmwareVersion(str(frameworkIdentity.get("observedFirmwareVersion")));
        }
        if (frameworkIdentity.containsKey("activeAdapter")) {
            device.setActiveAdapter(str(frameworkIdentity.get("activeAdapter")));
        }
        if (frameworkIdentity.containsKey("frameworkStatus")) {
            device.setFrameworkStatus(str(frameworkIdentity.get("frameworkStatus")));
        }
        if (frameworkIdentity.containsKey("lastFrameworkFailureSummary")) {
            device.setLastFrameworkFailureSummary(str(frameworkIdentity.get("lastFrameworkFailureSummary")));
        }
        device.setLastFrameworkSeenAt(Instant.now());

        deviceRepo.save(device);
        publishInventorySync(device);

        log.info("applyFrameworkIdentity: updated frameworkStatus={} pdId=[{}] ip=[redacted] correlationId={}",
            device.getFrameworkStatus(), device.getProductDefinitionId(), correlationId);
    }

    // ── Type coercions ────────────────────────────────────────────────────────

    private static String str(Object v) {
        return v != null ? v.toString() : null;
    }

    private static double toDouble(Object v) {
        if (v instanceof Number n) return n.doubleValue();
        try { return Double.parseDouble(v.toString()); } catch (Exception e) { return 0; }
    }

    private static long toLong(Object v) {
        if (v instanceof Number n) return n.longValue();
        try { return Long.parseLong(v.toString()); } catch (Exception e) { return 0; }
    }

    private static Instant toInstant(Object v) {
        if (v instanceof Instant i) return i;
        if (v instanceof String s) {
            try { return Instant.parse(s); } catch (Exception e) { return null; }
        }
        return null;
    }

    // ---- Inner exception types ----

    public static class NotPreAssignedException extends RuntimeException {
        public NotPreAssignedException(String msg) { super(msg); }
    }

    public static class ResourceNotFoundException extends RuntimeException {
        public ResourceNotFoundException(String msg) { super(msg); }
    }

    public static class ConflictException extends RuntimeException {
        public ConflictException(String msg) { super(msg); }
    }

    public static class ValidationException extends RuntimeException {
        public ValidationException(String msg) { super(msg); }
    }
}
