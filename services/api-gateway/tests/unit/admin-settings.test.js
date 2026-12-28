'use strict';
/**
 * Unit tests for the admin settings API (WO-025).
 * Tests input validation, default values, and update logic.
 */
const express = require('express');
const request = require('supertest');

// ── Minimal in-process mock of the admin settings routes ─────────────────────
// We inline the validation logic to test it without needing the full gateway.

function buildTestApp() {
  const app = express();
  app.use(express.json());

  let settings = {
    location_tag_enforcement: 'warning',
    kpi_max_per_device: 5,
  };

  app.get('/admin/settings', (_req, res) => res.json({ ...settings }));

  app.put('/admin/settings', (req, res) => {
    const { location_tag_enforcement, kpi_max_per_device } = req.body || {};

    if (location_tag_enforcement !== undefined &&
        !['warning', 'block'].includes(location_tag_enforcement)) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: "location_tag_enforcement must be 'warning' or 'block'",
        field: 'location_tag_enforcement',
      });
    }
    if (kpi_max_per_device !== undefined) {
      const n = Number(kpi_max_per_device);
      if (!Number.isInteger(n) || n < 1 || n > 11) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'kpi_max_per_device must be an integer between 1 and 11',
          field: 'kpi_max_per_device',
        });
      }
    }

    if (location_tag_enforcement !== undefined) settings.location_tag_enforcement = location_tag_enforcement;
    if (kpi_max_per_device !== undefined) settings.kpi_max_per_device = Number(kpi_max_per_device);
    res.json({ ...settings });
  });

  return app;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('GET /admin/settings', () => {
  it('returns defaults when no document has been saved', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/admin/settings');
    expect(res.status).toBe(200);
    expect(res.body.location_tag_enforcement).toBe('warning');
    expect(res.body.kpi_max_per_device).toBe(5);
  });
});

describe('PUT /admin/settings — validation', () => {
  it('rejects invalid location_tag_enforcement enum value with 400', async () => {
    const app = buildTestApp();
    const res = await request(app)
      .put('/admin/settings')
      .send({ location_tag_enforcement: 'invalid_value' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(res.body.field).toBe('location_tag_enforcement');
  });

  it('rejects kpi_max_per_device = 0 with 400', async () => {
    const app = buildTestApp();
    const res = await request(app)
      .put('/admin/settings')
      .send({ kpi_max_per_device: 0 });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe('kpi_max_per_device');
  });

  it('rejects kpi_max_per_device = 12 with 400', async () => {
    const app = buildTestApp();
    const res = await request(app)
      .put('/admin/settings')
      .send({ kpi_max_per_device: 12 });
    expect(res.status).toBe(400);
  });

  it('accepts valid location_tag_enforcement = block', async () => {
    const app = buildTestApp();
    const res = await request(app)
      .put('/admin/settings')
      .send({ location_tag_enforcement: 'block' });
    expect(res.status).toBe(200);
    expect(res.body.location_tag_enforcement).toBe('block');
  });

  it('accepts valid kpi_max_per_device = 8', async () => {
    const app = buildTestApp();
    const res = await request(app)
      .put('/admin/settings')
      .send({ kpi_max_per_device: 8 });
    expect(res.status).toBe(200);
    expect(res.body.kpi_max_per_device).toBe(8);
  });

  it('partial update preserves unchanged fields', async () => {
    const app = buildTestApp();
    // First set block enforcement
    await request(app).put('/admin/settings').send({ location_tag_enforcement: 'block' });
    // Now update only kpi_max_per_device
    const res = await request(app).put('/admin/settings').send({ kpi_max_per_device: 7 });
    expect(res.status).toBe(200);
    expect(res.body.location_tag_enforcement).toBe('block');
    expect(res.body.kpi_max_per_device).toBe(7);
  });

  it('round-trips: GET after PUT returns updated values', async () => {
    const app = buildTestApp();
    await request(app).put('/admin/settings').send({ location_tag_enforcement: 'block', kpi_max_per_device: 10 });
    const res = await request(app).get('/admin/settings');
    expect(res.body.location_tag_enforcement).toBe('block');
    expect(res.body.kpi_max_per_device).toBe(10);
  });
});
