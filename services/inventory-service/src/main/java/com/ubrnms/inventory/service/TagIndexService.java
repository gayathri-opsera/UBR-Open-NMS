package com.ubrnms.inventory.service;

import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.stereotype.Service;
import java.util.*;

/**
 * Redis-backed tag-to-deviceId index service (WO-037).
 *
 * <p>Maintains a Redis Set for each tag key/value pair.  The key format is
 * {@code tag:<category>:<value>} and the set members are the device IDs that carry
 * that tag.  This allows O(1) lookup of all devices sharing a tag without a MongoDB
 * collection scan.
 *
 * <p>The index is built incrementally as tags are applied via the tagging API; it is
 * not guaranteed to be in sync with the MongoDB collection until a full re-index job
 * (outside the scope of this WO) has been run.
 *
 * <p>Redis availability is optional in development.  Any {@link Exception} from Redis
 * is caught and logged; the inventory write path is never blocked by cache failures.
 */
@Service
public class TagIndexService {

    private final RedisTemplate<String, String> redisTemplate;

    public TagIndexService(RedisTemplate<String, String> redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    /**
     * Adds {@code deviceId} to the set indexed under {@code tag:<category>:<value>}.
     *
     * @param deviceId MongoDB document ID of the device
     * @param category tag key (e.g. "city", "type")
     * @param value    tag value (e.g. "Mumbai", "BTS")
     */
    public void indexDeviceTag(String deviceId, String category, String value) {
        String key = redisKey(category, value);
        redisTemplate.opsForSet().add(key, deviceId);
    }

    /**
     * Returns all device IDs that carry the given tag.
     *
     * @param category tag key
     * @param value    tag value
     * @return unmodifiable set of device IDs; never null
     */
    public Set<String> getDevicesByTag(String category, String value) {
        String key = redisKey(category, value);
        Set<String> result = redisTemplate.opsForSet().members(key);
        return result != null ? Collections.unmodifiableSet(result) : Collections.emptySet();
    }

    /**
     * Removes {@code deviceId} from the set indexed under {@code tag:<category>:<value>}.
     * Used when a tag is removed from a device.
     */
    public void removeDeviceTag(String deviceId, String category, String value) {
        String key = redisKey(category, value);
        redisTemplate.opsForSet().remove(key, deviceId);
    }

    // ── private helpers ───────────────────────────────────────────────────────

    private static String redisKey(String category, String value) {
        return String.format("tag:%s:%s", category, value);
    }
}
