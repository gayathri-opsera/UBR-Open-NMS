package com.ubrnms.kpiquery.formula;

import org.junit.jupiter.api.Test;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Unit tests for {@link FormulaEvaluator} (WO-056).
 */
public class FormulaEvaluatorTest {

    private final FormulaEvaluator evaluator = new FormulaEvaluator();

    @Test
    public void testSimpleMetricSubstitution() {
        Map<String, Double> metrics = Map.of("cpu_utilization", 75.0);
        assertEquals(75.0, evaluator.evaluate("cpu_utilization", metrics), 0.01);
    }

    @Test
    public void testAdditionFormula() {
        Map<String, Double> metrics = Map.of("cpu_utilization", 50.0, "memory_utilization", 30.0);
        assertEquals(80.0, evaluator.evaluate("cpu_utilization+memory_utilization", metrics), 0.01);
    }

    @Test
    public void testDivisionFormula() {
        Map<String, Double> metrics = Map.of("online_devices", 90.0, "total_devices", 100.0);
        assertEquals(0.9, evaluator.evaluate("online_devices/total_devices", metrics), 0.01);
    }

    @Test
    public void testEmptyFormulaReturnsZero() {
        assertEquals(0.0, evaluator.evaluate("", Map.of()), 0.01);
    }

    @Test
    public void testUnknownMeasureDefaultsToZero() {
        assertEquals(0.0, evaluator.evaluate("unknown_metric", Map.of()), 0.01);
    }

    @Test
    public void testMultiplicationFormula() {
        Map<String, Double> metrics = Map.of("throughput_ul", 10.0, "connected_clients", 5.0);
        assertEquals(50.0, evaluator.evaluate("throughput_ul*connected_clients", metrics), 0.01);
    }

    @Test
    public void testSubtractionFormula() {
        Map<String, Double> metrics = Map.of("total_devices", 100.0, "offline_devices", 10.0);
        assertEquals(90.0, evaluator.evaluate("total_devices-offline_devices", metrics), 0.01);
    }

    @Test
    public void testNullFormulaReturnsZero() {
        assertEquals(0.0, evaluator.evaluate(null, Map.of()), 0.01);
    }

    @Test
    public void testDivisionByZeroReturnsZero() {
        Map<String, Double> metrics = Map.of("online_devices", 50.0, "total_devices", 0.0);
        assertEquals(0.0, evaluator.evaluate("online_devices/total_devices", metrics), 0.01);
    }

    @Test
    public void testLiteralNumberFormula() {
        // A formula with no measure names, just a literal number
        assertEquals(42.0, evaluator.evaluate("42.0", Map.of()), 0.01);
    }
}
