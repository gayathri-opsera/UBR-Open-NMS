package com.ubrnms.inventory.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import java.util.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * GPS reverse-geocoding service (WO-030).
 *
 * <p>When enabled, calls a Nominatim-compatible endpoint to resolve a GPS coordinate
 * into a set of tag suggestions (city, state, country) that an operator can apply to
 * a device via the tagging API.
 *
 * <p>The service is disabled by default ({@code gps.geocoding.enabled=false}).  Set
 * {@code GPS_GEOCODING_ENABLED=true} in the environment to activate it.
 *
 * <p>SECURITY: no credentials are sent to the geocoding provider.  The URL exposes only
 * the decimal latitude/longitude — no device serial, IP, or MAC is transmitted.
 */
@Service
public class GpsGeocodeService {
    private static final Logger log = LoggerFactory.getLogger(GpsGeocodeService.class);

    @Value("${gps.geocoding.enabled:false}")
    private boolean enabled;

    private final RestTemplate restTemplate = new RestTemplate();

    /**
     * Returns a map of tag suggestions for the given GPS coordinate.
     *
     * <p>Keys in the returned map correspond to location tag keys recognised by
     * {@code InventoryService.LOCATION_TAG_KEYS}: {@code city}, {@code state},
     * {@code country}.  The map is empty when geocoding is disabled, the provider
     * is unreachable, or the response does not contain the expected address fields.
     *
     * @param lat WGS-84 latitude
     * @param lon WGS-84 longitude
     * @return unmodifiable map of tag key → suggested value; never null
     */
    public Map<String, String> suggestTags(double lat, double lon) {
        if (!enabled) return Map.of();
        try {
            String url = String.format(
                "https://nominatim.openstreetmap.org/reverse?lat=%s&lon=%s&format=json",
                lat, lon);
            @SuppressWarnings("unchecked")
            Map<String, Object> response = restTemplate.getForObject(url, Map.class);
            if (response == null) return Map.of();
            @SuppressWarnings("unchecked")
            Map<String, String> address = (Map<String, String>) response.get("address");
            if (address == null) return Map.of();
            Map<String, String> suggestions = new LinkedHashMap<>();
            if (address.containsKey("city")) suggestions.put("city", address.get("city"));
            else if (address.containsKey("town")) suggestions.put("city", address.get("town"));
            if (address.containsKey("state")) suggestions.put("state", address.get("state"));
            if (address.containsKey("country")) suggestions.put("country", address.get("country"));
            return Collections.unmodifiableMap(suggestions);
        } catch (Exception e) {
            log.warn("GPS geocoding failed: {}", e.getMessage());
            return Map.of();
        }
    }
}
