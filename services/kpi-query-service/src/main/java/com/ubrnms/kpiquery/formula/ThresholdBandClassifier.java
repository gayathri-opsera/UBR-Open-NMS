package com.ubrnms.kpiquery.formula;

import org.springframework.stereotype.Component;

/**
 * Classifies a metric value into a performance band (WO-039).
 *
 * <p>Supports both "higher is better" (e.g. availability, throughput) and
 * "lower is better" (e.g. latency, error rate) metrics via the
 * {@code lowerIsBetter} flag.
 *
 * <p>Bands:
 * <ul>
 *   <li>{@link Band#EXCELLENT} — value is within the best range</li>
 *   <li>{@link Band#GOOD} — value is within the acceptable range</li>
 *   <li>{@link Band#NEEDS_IMPROVEMENT} — value is outside the acceptable range</li>
 *   <li>{@link Band#UNKNOWN} — reserved for cases where the value cannot be classified</li>
 * </ul>
 */
@Component
public class ThresholdBandClassifier {

    /** Performance band assigned to a metric value. */
    public enum Band { EXCELLENT, GOOD, NEEDS_IMPROVEMENT, UNKNOWN }

    /**
     * Classifies a metric value into a performance band.
     *
     * @param value        the metric value to classify
     * @param excellentMin lower bound of the EXCELLENT range (used when {@code lowerIsBetter=false})
     * @param excellentMax upper bound of the EXCELLENT range (used when {@code lowerIsBetter=true})
     * @param goodMin      lower bound of the GOOD range (used when {@code lowerIsBetter=false})
     * @param goodMax      upper bound of the GOOD range (used when {@code lowerIsBetter=true})
     * @param lowerIsBetter true for metrics where a smaller value is better (e.g. latency, error rate)
     * @return the matching {@link Band}
     */
    public Band classify(double value, double excellentMin, double excellentMax,
                         double goodMin, double goodMax, boolean lowerIsBetter) {
        if (lowerIsBetter) {
            if (value <= excellentMax) return Band.EXCELLENT;
            if (value <= goodMax)      return Band.GOOD;
            return Band.NEEDS_IMPROVEMENT;
        } else {
            if (value >= excellentMin) return Band.EXCELLENT;
            if (value >= goodMin)      return Band.GOOD;
            return Band.NEEDS_IMPROVEMENT;
        }
    }
}
