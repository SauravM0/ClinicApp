'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { branchModuleKeys, type BranchModuleKey } from '../../../../packages/contracts/enterprise-modules';
import { apiRequest } from '../../shared/api';
import { useClinicAuth } from '../../shared/auth';
import { PortalShell } from '../../shared/PortalShell';
import { StatusPill } from '../../shared/StatusPill';
import { landingRouteForRole } from '../../shared/role-routes';
import type { BranchModule } from '../../shared/types';
import { usePortalAction } from '../../shared/useAction';
import { ADMIN_DEFAULT_EMAIL, ADMIN_NAV } from './AdminNav';

const MODULE_DESCRIPTIONS: Record<BranchModuleKey, string> = {
  LAB: 'Pathology orders, sample accessioning, TAT tracking, and critical alert verification.',
  PHARMACY: 'FEFO batch stock receipts, dispensing, return quarantine, and Schedule H1 register.',
  IPD: 'In-patient wards, admissions, bed transfers, nursing MAR, ward indents, and TPA claims.',
};

export function ModulesView() {
  const { token, context, branchModules, refreshModules } = useClinicAuth();
  const { busy, error, notice, setNotice, run, getKey, dropKey } = usePortalAction();
  const isAdmin = context?.role === 'admin';

  useEffect(() => {
    if (!token || !isAdmin) return;
    void refreshModules().catch(() => undefined);
  }, [token, isAdmin, refreshModules]);

  function resolveModule(key: BranchModuleKey): BranchModule {
    return (
      branchModules.find(item => item.module_key === key) ?? {
        module_key: key,
        enabled: true,
        config_version: 0,
        updated_at: null,
      }
    );
  }

  function handleToggle(mod: BranchModule) {
    if (!token || !isAdmin) return;
    const payload = {
      enabled: !mod.enabled,
      expected_version: mod.config_version,
    };
    const keyPayload = { module_key: mod.module_key, ...payload };

    void run(async () => {
      const idempotencyKey = getKey(keyPayload);
      await apiRequest<BranchModule>(`/admin/modules/${mod.module_key}`, token, {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
      dropKey(keyPayload);
      await refreshModules();
      setNotice(
        `${mod.module_key} ${payload.enabled ? 'enabled' : 'disabled'} for ${context?.branch ?? 'branch'}.`,
      );
    });
  }

  return (
    <PortalShell
      portal="admin"
      caption="ADMIN PORTAL"
      title="Branch Modules"
      subtitle="Enable or disable branch-level clinical modules with optimistic version checks"
      nav={ADMIN_NAV}
      error={error}
      notice={notice}
      defaultEmail={ADMIN_DEFAULT_EMAIL}
    >
      {!isAdmin ? (
        <section className="card">
          <div className="card-title">
            <h2>Administrator role required</h2>
            <span className="pill">{context?.role ?? 'unknown'}</span>
          </div>
          <p className="muted">
            Branch module configuration is restricted to clinic administrators (<code>admin</code>).
          </p>
          <Link className="btn-link" href={landingRouteForRole(context?.role ?? '')}>
            Return to your workspace
          </Link>
        </section>
      ) : (
        <section className="card">
          <div className="card-title">
            <h2>Configured branch modules</h2>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void run(() => refreshModules().then(() => setNotice('Module status refreshed.')))}
            >
              Refresh
            </button>
          </div>
          <p className="muted">
            Disabling a module requires active pending work in that department to be completed first.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Module</th>
                  <th>Scope</th>
                  <th>Status</th>
                  <th>Version</th>
                  <th>Last updated</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {branchModuleKeys.map(key => {
                  const mod = resolveModule(key);
                  return (
                    <tr key={mod.module_key}>
                      <td>
                        <strong>{mod.module_key}</strong>
                      </td>
                      <td className="muted">{MODULE_DESCRIPTIONS[mod.module_key]}</td>
                      <td>
                        <StatusPill value={mod.enabled ? 'ENABLED' : 'DISABLED'} />
                      </td>
                      <td className="reference">v{mod.config_version}</td>
                      <td className="reference">
                        {mod.updated_at ? new Date(mod.updated_at).toLocaleString() : 'Default'}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={mod.enabled ? 'secondary' : undefined}
                          disabled={busy}
                          aria-label={`${mod.enabled ? 'Disable' : 'Enable'} ${mod.module_key}`}
                          onClick={() => handleToggle(mod)}
                        >
                          {mod.enabled ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </PortalShell>
  );
}
