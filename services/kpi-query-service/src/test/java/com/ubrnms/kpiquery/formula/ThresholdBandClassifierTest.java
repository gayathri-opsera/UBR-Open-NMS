package com.ubrnms.kpiquery.formula;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static com.ubrnms.kpiquery.formula.ThresholdBandClassifier.Band.*;

/**
 * Unit tests for {@link ThresholdBandClassifier} (WO-056).
 */
public class ThresholdBandClassifierTest {

    private final ThresholdBandClassifier classifier = new ThresholdBandClassifier();

    @Test
    public void testHigherIsBetterExcellent() {
        // Availability: 95% — excellent threshold ≥90%
        assertEquals(EXCELLENT, classifier.classify(95.0, 90.0, 100.0, 70.0, 90.0, false));
    }

    @Test
    public void testHigherIsBetterGood() {
        // Availability: 80% — good threshold ≥70%, below excellent ≥90%
        assertEquals(GOOD, classifier.classify(80.0, 90.0, 100.0, 70.0, 90.0, false));
    }

    @Test
    public void testHigherIsBetterNeedsImprovement() {
        // Availability: 60% — below good threshold ≥70%
        assertEquals(NEEDS_IMPROVEMENT, classifier.classify(60.0, 90.0, 100.0, 70.0, 90.0, false));
    }

    @Test
    public void testLowerIsBetterExcellent() {
        // Latency: 10ms — excellent ≤20ms
        assertEquals(EXCELLENT, classifier.classify(10.0, 0.0, 20.0, 20.0, 50.0, true));
    }

    @Test
    public void testLowerIsBetterGood() {
        // Latency: 35ms — good ≤50ms, above excellent ≤20ms
        assertEquals(GOOD, classifier.classify(35.0, 0.0, 20.0, 20.0, 50.0, true));
    }

    @Test
    public void testLowerIsBetterNeedsImprovement() {
        // Latency: 80ms — above good threshold ≤50ms
        assertEquals(NEEDS_IMPROVEMENT, classifier.classify(80.0, 0.0, 20.0, 20.0, 50.0, true));
    }

    @Test
    public void testExactlyAtExcellentBoundary_higherIsBetter() {
        // Value exactly at excellent minimum boundary should be EXCELLENT
        assertEquals(EXCELLENT, classifier.classify(90.0, 90.0, 100.0, 70.0, 90.0, false));
    }

    @Test
    public void testExactlyAtGoodBoundary_lowerIsBetter() {
        // Value exactly at good maximum boundary should be GOOD
        assertEquals(GOOD, classifier.classify(50.0, 0.0, 20.0, 20.0, 50.0, true));
    }
}
