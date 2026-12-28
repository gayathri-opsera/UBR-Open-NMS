package com.ubrnms.inventory.model;

import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.AllArgsConstructor;
import org.springframework.data.mongodb.core.mapping.Field;

/**
 * Metadata tag applied to a device (NMS-IV-06, WO-004).
 *
 * <p>Field naming convention: 'key' + 'value' — matches shared-libs Java/Python/Go/TypeScript.
 *
 * <p>MongoDB backward compatibility: existing documents persisted before WO-004 store
 * the category under the field name "type".  The {@code @Field("type")} annotation on
 * {@code key} instructs spring-data-mongodb to read "type" from the document and map it
 * into this field, while new writes will use the Java field name "key".
 * Both old and new documents coexist in the collection without data loss.
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class DeviceTag {

    /**
     * Tag category / key (e.g. "city", "circle", "site", "type").
     *
     * <p>{@code @Field("type")} preserves backward-compatible reads of MongoDB documents
     * that were persisted before the WO-004 rename.  New documents are written with the
     * field name "key".
     */
    @Field("type")
    private String key;

    /** Tag value (e.g. "Mumbai", "Delhi-North", "MH-Tower-04"). */
    private String value;
}
