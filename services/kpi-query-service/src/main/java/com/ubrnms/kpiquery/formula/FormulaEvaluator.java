package com.ubrnms.kpiquery.formula;

import org.springframework.stereotype.Component;
import java.util.*;
import java.util.regex.*;

/**
 * Server-side formula evaluator for KPI metric expressions (WO-039).
 *
 * <p>Evaluates arithmetic formulas that reference named KPI measures.  Measure names
 * are substituted with their numeric values before the expression is evaluated.
 *
 * <p>Supported operators: {@code +}, {@code -}, {@code *}, {@code /}.
 * Division by zero is handled gracefully (returns 0.0 instead of throwing).
 *
 * <p>All recognised measure names are listed in {@link #MEASURE_PATTERN}.  Any measure
 * name not present in the supplied {@code metrics} map defaults to 0.0.
 */
@Component
public class FormulaEvaluator {

    private static final Pattern MEASURE_PATTERN = Pattern.compile(
        "\\b(cpu_utilization|memory_utilization|throughput_ul|throughput_dl|rssi|snr|" +
        "channel_utilization|connected_clients|tx_power|retry_rate|temperature|" +
        "availability_pct|uptime_hours|downtime_events|active_alarms|critical_alarms|" +
        "alarm_rate|mttr_hours|total_devices|online_devices|offline_devices)\\b"
    );

    /**
     * Evaluates a formula string against a map of known metric values.
     *
     * <p>Example:
     * <pre>
     *   evaluate("online_devices/total_devices", Map.of("online_devices", 90.0, "total_devices", 100.0))
     *   // returns 0.9
     * </pre>
     *
     * @param formula the formula string; may contain measure names and arithmetic operators
     * @param metrics map from measure name to its numeric value
     * @return evaluated result, or 0.0 when the formula is null/empty or evaluation fails
     */
    public double evaluate(String formula, Map<String, Double> metrics) {
        if (formula == null || formula.isEmpty()) return 0.0;
        // Replace measure names with their values
        String expression = formula;
        Matcher m = MEASURE_PATTERN.matcher(formula);
        while (m.find()) {
            String measure = m.group();
            double value = metrics.getOrDefault(measure, 0.0);
            expression = expression.replace(measure, String.valueOf(value));
        }
        // Simple expression evaluator (arithmetic only)
        return evalArithmetic(expression);
    }

    // ── private arithmetic evaluator ──────────────────────────────────────────

    /**
     * Recursively evaluates a simple arithmetic expression.
     *
     * <p>Operator precedence is handled by processing addition/subtraction last
     * (lowest precedence) and multiplication/division first (highest precedence),
     * which is correct for left-to-right evaluation of flat expressions.
     */
    private double evalArithmetic(String expr) {
        try {
            expr = expr.trim();
            // Handle + and - (lowest precedence — evaluated last via right-split)
            int lastPlus  = expr.lastIndexOf('+');
            int lastMinus = expr.lastIndexOf('-', expr.length() - 1);
            int splitAt   = Math.max(lastPlus, lastMinus);
            if (splitAt > 0) {
                double left  = evalArithmetic(expr.substring(0, splitAt));
                char   op    = expr.charAt(splitAt);
                double right = evalArithmetic(expr.substring(splitAt + 1));
                return op == '+' ? left + right : left - right;
            }
            // Handle * and / (higher precedence)
            int lastMul = expr.lastIndexOf('*');
            int lastDiv = expr.lastIndexOf('/');
            splitAt = Math.max(lastMul, lastDiv);
            if (splitAt > 0) {
                double left  = evalArithmetic(expr.substring(0, splitAt));
                char   op    = expr.charAt(splitAt);
                double right = evalArithmetic(expr.substring(splitAt + 1));
                return op == '*' ? left * right : (right != 0 ? left / right : 0.0);
            }
            return Double.parseDouble(expr.trim());
        } catch (Exception e) {
            return 0.0;
        }
    }
}
