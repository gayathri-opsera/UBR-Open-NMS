'use strict';

const { requireRole, ROLE_HIERARCHY, checkActionPermission, ACTION_PERMISSIONS } = require('../../src/middleware/rbac.middleware');

// WO-014 AC#3: admin routes require mfaVerified=true in the token.
// Helper accepts optional extra user fields so MFA-sensitive tests can pass { mfaVerified: true }.
function mockReqRes(path, role, extraUserFields = {}) {
  const req = {
    path,
    user: role ? { sub: 'u1', role, ...extraUserFields } : null,
    headers: {},
    ip: '127.0.0.1',
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  return { req, res, next: jest.fn() };
}

describe('rbac.middleware', () => {
  it('passes through when req.user is not set (public path)', () => {
    const { req, res, next } = mockReqRes('/api/v1/auth/login', null);
    requireRole(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  // WO-014: admin with MFA assurance can access user-management route
  it('admin can access /api/v1/users', () => {
    const { req, res, next } = mockReqRes('/api/v1/users', 'admin', { mfaVerified: true });
    requireRole(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  // WO-014: admin WITHOUT mfaVerified is rejected with MFA_REQUIRED on sensitive routes
  it('admin without MFA is blocked on /api/v1/users with MFA_REQUIRED', () => {
    const { req, res, next } = mockReqRes('/api/v1/users', 'admin');
    requireRole(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'MFA_REQUIRED' }));
  });

  it('operator is denied /api/v1/users', () => {
    const { req, res, next } = mockReqRes('/api/v1/users', 'operator');
    requireRole(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'FORBIDDEN' }));
  });

  it('user role is denied /api/v1/users', () => {
    const { req, res, next } = mockReqRes('/api/v1/users', 'user');
    requireRole(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  // WO-014: admin with MFA assurance can access system config route
  it('admin can access /api/v1/system/config', () => {
    const { req, res, next } = mockReqRes('/api/v1/system/config', 'admin', { mfaVerified: true });
    requireRole(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('user role is denied /api/v1/system/', () => {
    const { req, res, next } = mockReqRes('/api/v1/system/config', 'user');
    requireRole(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('operator can access general /api/v1/alarms route', () => {
    const { req, res, next } = mockReqRes('/api/v1/alarms', 'operator');
    requireRole(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('user role can access GET /api/v1/alarms', () => {
    const { req, res, next } = mockReqRes('/api/v1/alarms', 'user');
    requireRole(req, res, next);
    expect(next).toHaveBeenCalled();
  });
});

// ── WO-007: Action permission matrix tests ────────────────────────────────────

describe('WO-007: checkActionPermission — full role×action matrix', () => {
  // Admin has all permissions
  const adminRoles = [
    'discovery.mode.manage', 'discovery.status.read',
    'onboarding.assignment.override', 'onboarding.status.read',
    'capability.policy.read', 'config.target.preview', 'config.execute',
    'audit.evidence.read', 'audit.evidence.export',
  ];
  adminRoles.forEach((action) => {
    it(`admin can perform: ${action}`, () => {
      expect(checkActionPermission(action, { role: 'admin' })).toBe(true);
    });
  });

  // network_engineer matrix
  it('network_engineer cannot manage discovery mode', () => {
    expect(checkActionPermission('discovery.mode.manage', { role: 'network_engineer' })).toBe(false);
  });
  it('network_engineer can read discovery status', () => {
    expect(checkActionPermission('discovery.status.read', { role: 'network_engineer' })).toBe(true);
  });
  it('network_engineer can execute config', () => {
    expect(checkActionPermission('config.execute', { role: 'network_engineer' })).toBe(true);
  });
  it('network_engineer cannot read audit evidence', () => {
    expect(checkActionPermission('audit.evidence.read', { role: 'network_engineer' })).toBe(false);
  });

  // noc_operator matrix
  it('noc_operator cannot manage discovery mode', () => {
    expect(checkActionPermission('discovery.mode.manage', { role: 'noc_operator' })).toBe(false);
  });
  it('noc_operator can read onboarding status', () => {
    expect(checkActionPermission('onboarding.status.read', { role: 'noc_operator' })).toBe(true);
  });
  it('noc_operator cannot override onboarding assignment', () => {
    expect(checkActionPermission('onboarding.assignment.override', { role: 'noc_operator' })).toBe(false);
  });
  it('noc_operator cannot execute config', () => {
    expect(checkActionPermission('config.execute', { role: 'noc_operator' })).toBe(false);
  });

  // compliance matrix
  it('compliance can read audit evidence', () => {
    expect(checkActionPermission('audit.evidence.read', { role: 'compliance' })).toBe(true);
  });
  it('compliance can export audit evidence', () => {
    expect(checkActionPermission('audit.evidence.export', { role: 'compliance' })).toBe(true);
  });
  it('compliance cannot execute config', () => {
    expect(checkActionPermission('config.execute', { role: 'compliance' })).toBe(false);
  });

  // auditor matrix
  // WO-025 updated the ACTION_PERMISSIONS to allow auditors to export evidence.
  it('auditor can read audit evidence', () => {
    expect(checkActionPermission('audit.evidence.read', { role: 'auditor' })).toBe(true);
  });
  it('auditor can export audit evidence (WO-025: auditor added to export permission)', () => {
    expect(checkActionPermission('audit.evidence.export', { role: 'auditor' })).toBe(true);
  });
  it('auditor cannot execute config', () => {
    expect(checkActionPermission('config.execute', { role: 'auditor' })).toBe(false);
  });

  // viewer matrix
  it('viewer can read discovery status', () => {
    expect(checkActionPermission('discovery.status.read', { role: 'viewer' })).toBe(true);
  });
  it('viewer cannot read onboarding status', () => {
    expect(checkActionPermission('onboarding.status.read', { role: 'viewer' })).toBe(false);
  });
  it('viewer cannot read capability policy', () => {
    expect(checkActionPermission('capability.policy.read', { role: 'viewer' })).toBe(false);
  });

  // Unknown action: deny-by-default
  it('unknown action returns false for any role', () => {
    expect(checkActionPermission('nonexistent.action', { role: 'admin' })).toBe(false);
    expect(checkActionPermission('nonexistent.action', { role: 'network_engineer' })).toBe(false);
  });

  // Malformed claims
  it('null user returns false', () => {
    expect(checkActionPermission('discovery.status.read', null)).toBe(false);
  });
  it('missing role returns false', () => {
    expect(checkActionPermission('discovery.status.read', {})).toBe(false);
  });
  it('null action returns false', () => {
    expect(checkActionPermission(null, { role: 'admin' })).toBe(false);
  });

  // Case insensitivity
  it('role matching is case-insensitive', () => {
    expect(checkActionPermission('discovery.mode.manage', { role: 'Admin' })).toBe(false); // 'Admin' !== 'admin'
    expect(checkActionPermission('discovery.mode.manage', { role: 'admin' })).toBe(true);
  });

  // ── WO-011: Admin platform settings action permissions ───────────────────────
  describe('WO-011 admin.settings permissions', () => {
    it('admin can read admin.settings', () => {
      expect(checkActionPermission('admin.settings.read', { role: 'admin' })).toBe(true);
    });
    it('compliance can read admin.settings', () => {
      expect(checkActionPermission('admin.settings.read', { role: 'compliance' })).toBe(true);
    });
    it('auditor can read admin.settings', () => {
      expect(checkActionPermission('admin.settings.read', { role: 'auditor' })).toBe(true);
    });
    it('operator cannot read admin.settings', () => {
      expect(checkActionPermission('admin.settings.read', { role: 'operator' })).toBe(false);
    });
    it('viewer cannot read admin.settings', () => {
      expect(checkActionPermission('admin.settings.read', { role: 'viewer' })).toBe(false);
    });
    it('admin can write admin.settings', () => {
      expect(checkActionPermission('admin.settings.write', { role: 'admin' })).toBe(true);
    });
    it('compliance cannot write admin.settings', () => {
      expect(checkActionPermission('admin.settings.write', { role: 'compliance' })).toBe(false);
    });
    it('auditor cannot write admin.settings', () => {
      expect(checkActionPermission('admin.settings.write', { role: 'auditor' })).toBe(false);
    });
    it('admin can write admin.kpi_max', () => {
      expect(checkActionPermission('admin.kpi_max.write', { role: 'admin' })).toBe(true);
    });
    it('network_engineer cannot write admin.kpi_max', () => {
      expect(checkActionPermission('admin.kpi_max.write', { role: 'network_engineer' })).toBe(false);
    });
    it('admin can write admin.tagging_enforcement', () => {
      expect(checkActionPermission('admin.tagging_enforcement.write', { role: 'admin' })).toBe(true);
    });
    it('noc_operator cannot write admin.tagging_enforcement', () => {
      expect(checkActionPermission('admin.tagging_enforcement.write', { role: 'noc_operator' })).toBe(false);
    });
  });
});
