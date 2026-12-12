import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import type { HiveDepartment, HiveRegistry } from '../../../preload';
import { useStore } from '@/store/store';
import { PixelButton } from '@/components/PixelButton';
import { Icon } from '@/components/Icon';

export type MainView = 'org' | 'floor' | 'mission';
export type FloorDepartment = { id: string; name: string; color?: string };

interface OrgUiState {
  /** Department preset for the next "Add agent" spawn (read by AddAgentModal). */
  addPreset: { departmentId: string; isDirector: boolean } | null;
  setAddPreset: (preset: OrgUiState['addPreset']) => void;
  /** Main area: the Organization board or the office floor. */
  mainView: MainView;
  setMainView: (view: MainView) => void;
  /** Department whose office the floor shows; null shows the whole company. */
  floorDepartment: FloorDepartment | null;
  openDepartmentFloor: (dept: FloorDepartment | null) => void;
  /** agentId → departmentId, kept in sync with the hive registry. */
  membership: Record<string, string>;
  setMembership: (membership: Record<string, string>) => void;
}

const VIEW_KEY = 'rd.mainView';
const initialView = (): MainView => {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === 'floor' || v === 'mission' ? v : 'org';
  } catch { return 'org'; }
};
const persistView = (view: MainView): void => {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* private mode */ }
};

export const useOrgUi = create<OrgUiState>((set) => ({
  addPreset: null,
  setAddPreset: (addPreset) => set({ addPreset }),
  mainView: initialView(),
  setMainView: (mainView) => { persistView(mainView); set({ mainView, floorDepartment: null }); },
  floorDepartment: null,
  openDepartmentFloor: (floorDepartment) => { persistView('floor'); set({ mainView: 'floor', floorDepartment }); },
  membership: {},
  setMembership: (membership) => set({ membership })
}));

/** Keeps useOrgUi.membership in sync with the hive registry (mounted once by App). */
export function useDepartmentMembership(): void {
  const setMembership = useOrgUi((s) => s.setMembership);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const reg = await window.cth.hiveRegistry();
      if (!alive) return;
      const next: Record<string, string> = {};
      for (const [id, meta] of Object.entries(reg?.agents ?? {})) {
        if (meta?.departmentId) next[id] = meta.departmentId;
      }
      setMembership(next);
    };
    void refresh();
    const offDeps = window.cth.onHiveDepartments(() => { void refresh(); });
    const offSpawn = window.cth.onHiveAgentSpawned(() => { void refresh(); });
    return () => { alive = false; offDeps(); offSpawn(); };
  }, [setMembership]);
}

/** Starter organization (the Deskathon plan): departments only, no agents spawned.
 *  Names and missions come from the locale (`org.starter.<key>`), so they are
 *  created in the language the board is shown in. */
export const STARTER_DEPARTMENTS: Array<{ key: string; color: string }> = [
  { key: 'marketIntelligence', color: '#3b82f6' },
  { key: 'finance', color: '#16a34a' },
  { key: 'marketingGrowth', color: '#ea580c' },
  { key: 'creativeProduction', color: '#db2777' },
  { key: 'technology', color: '#7c3aed' },
  { key: 'operationsLogistics', color: '#0891b2' },
  { key: 'salesService', color: '#ca8a04' },
  { key: 'auditRisk', color: '#dc2626' }
];

type Member = {
  id: string;
  name: string;
  role: string;
  status: string;
  isDirector: boolean;
  departmentId?: string;
  webAccess: boolean;
};

const NONE = '__none__';

export function OrgBoard(): JSX.Element {
  const { t } = useTranslation();
  const agents = useStore((s) => s.agents);
  const select = useStore((s) => s.select);
  const selectedId = useStore((s) => s.selectedId);
  const setAddAgentOpen = useStore((s) => s.setAddAgentOpen);
  const setAddPreset = useOrgUi((s) => s.setAddPreset);
  const openDepartmentFloor = useOrgUi((s) => s.openDepartmentFloor);

  const [departments, setDepartments] = useState<HiveDepartment[]>([]);
  const [registry, setRegistry] = useState<HiveRegistry['agents']>({});
  const [draftName, setDraftName] = useState('');
  const [draftMission, setDraftMission] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [deps, reg] = await Promise.all([window.cth.hiveDepartments(), window.cth.hiveRegistry()]);
    setDepartments(Array.isArray(deps) ? deps : []);
    setRegistry(reg?.agents ?? {});
  }, []);

  useEffect(() => {
    void refresh();
    const offDeps = window.cth.onHiveDepartments((deps) => { setDepartments(deps); void refresh(); });
    const offSpawn = window.cth.onHiveAgentSpawned(() => { void refresh(); });
    return () => { offDeps(); offSpawn(); };
  }, [refresh]);

  // Live floor agents, joined with their department membership from the hive registry.
  const members: Member[] = useMemo(() => agents
    .filter((a) => !a.isGod)
    .map((a) => ({
      id: a.id,
      name: a.name,
      role: a.description,
      status: a.status,
      isDirector: registry[a.id]?.isDirector === true,
      departmentId: registry[a.id]?.departmentId,
      webAccess: registry[a.id]?.webAccess === true
    })), [agents, registry]);
  const ceo = agents.find((a) => a.isGod);

  const run = async (p: Promise<{ ok: boolean; error?: string }>) => {
    setError(null);
    const res = await p;
    if (!res.ok) setError(res.error ?? t('org.failed'));
    return res.ok;
  };

  const createDepartment = async () => {
    if (await run(window.cth.hiveSaveDepartment({ name: draftName, mission: draftMission }))) {
      setDraftName('');
      setDraftMission('');
    }
  };

  const seedStarter = async () => {
    const existing = new Set(departments.map((d) => d.name.toLowerCase()));
    for (const { key, color } of STARTER_DEPARTMENTS) {
      const name = t(`org.starter.${key}.name`);
      if (!existing.has(name.toLowerCase())) {
        await run(window.cth.hiveSaveDepartment({ name, mission: t(`org.starter.${key}.mission`), color }));
      }
    }
  };

  const addAgent = (departmentId: string | null, isDirector: boolean) => {
    setAddPreset(departmentId ? { departmentId, isDirector } : null);
    setAddAgentOpen(true);
  };

  const columns: Array<{ dept: HiveDepartment | null; list: Member[] }> = [
    ...departments.map((d) => ({
      dept: d,
      list: members.filter((m) => m.departmentId === d.id)
        .sort((a, b) => Number(b.isDirector) - Number(a.isDirector) || a.name.localeCompare(b.name))
    })),
    { dept: null, list: members.filter((m) => !m.departmentId || !departments.some((d) => d.id === m.departmentId)) }
  ];

  return (
    <div className="rd-org" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontFamily: 'var(--cth-font-display)', fontSize: 12 }}>{t('org.title')}</div>
        <div style={{ fontSize: 12, color: 'var(--cth-ink-500)' }}>
          {t('org.summary', { departments: departments.length, agents: members.length })}
        </div>
        {ceo && (
          <button type="button" onClick={() => select(ceo.id)} style={chip(selectedId === ceo.id, '#111827')}>
            ★ {t('org.ceo')}: {ceo.name}
          </button>
        )}
        <div style={{ flex: 1 }} />
        {departments.length === 0 && (
          <PixelButton variant="secondary" size="sm" onClick={() => void seedStarter()}>{t('org.seedStarter')}</PixelButton>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void createDepartment(); }}
          placeholder={t('org.newDepartmentName')}
          aria-label={t('org.newDepartmentName')}
          style={input(220)}
        />
        <input
          value={draftMission}
          onChange={(e) => setDraftMission(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void createDepartment(); }}
          placeholder={t('org.missionOptional')}
          aria-label={t('org.missionOptional')}
          style={input(320)}
        />
        <PixelButton variant="primary" size="sm" onClick={() => void createDepartment()} disabled={!draftName.trim()}>
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Icon name="plus" /> {t('org.addDepartment')}</span>
        </PixelButton>
        {error && <span role="alert" style={{ color: 'var(--cth-danger, #dc2626)', fontSize: 12 }}>{error}</span>}
      </div>

      <div style={{
        flex: 1, minHeight: 0, overflow: 'auto', display: 'grid', gap: 12, alignItems: 'start', paddingBottom: 48,
        gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))'
      }}>
        {columns.map(({ dept, list }) => (
          <section
            key={dept?.id ?? NONE}
            aria-label={dept?.name ?? t('org.unassigned')}
            style={{
              minWidth: 0, maxHeight: 420, display: 'flex', flexDirection: 'column',
              background: 'var(--cth-paper-100)', boxShadow: 'inset 0 0 0 1px var(--cth-ink-300)', borderRadius: 4,
              borderTop: `4px solid ${dept?.color ?? 'var(--cth-ink-300)'}`
            }}
          >
            <header style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {dept && editing === dept.id ? (
                <input
                  autoFocus
                  defaultValue={dept.name}
                  aria-label={t('org.rename')}
                  style={input('100%')}
                  onBlur={(e) => { void run(window.cth.hiveSaveDepartment({ id: dept.id, name: e.target.value })); setEditing(null); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {dept ? (
                    <button
                      type="button"
                      onClick={() => openDepartmentFloor({ id: dept.id, name: dept.name, color: dept.color })}
                      title={t('org.openOffice')}
                      aria-label={t('org.openOfficeOf', { name: dept.name })}
                      style={{
                        flex: 1, minWidth: 0, textAlign: 'left', padding: 0, border: 'none', background: 'none',
                        cursor: 'pointer', fontSize: 13, fontWeight: 700, color: 'var(--cth-ink-900)'
                      }}
                    >
                      {dept.name} <span aria-hidden style={{ fontWeight: 400, color: 'var(--cth-ink-500)' }}>→</span>
                    </button>
                  ) : (
                    <strong style={{ fontSize: 13, flex: 1 }}>{t('org.unassigned')}</strong>
                  )}
                  <span style={{ fontSize: 11, color: 'var(--cth-ink-500)' }}>{list.length}</span>
                  {dept && (
                    <>
                      <button type="button" onClick={() => setEditing(dept.id)} title={t('org.rename')} aria-label={t('org.rename')} style={iconBtn}>✎</button>
                      <button
                        type="button"
                        title={t('org.delete')}
                        aria-label={t('org.delete')}
                        style={iconBtn}
                        onClick={() => {
                          if (window.confirm(t('org.confirmDelete', { name: dept.name }))) void run(window.cth.hiveDeleteDepartment(dept.id));
                        }}
                      >✕</button>
                    </>
                  )}
                </div>
              )}
              {dept?.mission && <div style={{ fontSize: 11, lineHeight: '15px', color: 'var(--cth-ink-700)' }}>{dept.mission}</div>}
            </header>

            <ul style={{ listStyle: 'none', margin: 0, padding: '0 8px', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {list.map((m) => (
                <li key={m.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => select(m.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter') select(m.id); }}
                    style={{
                      padding: '6px 8px', borderRadius: 3, cursor: 'pointer',
                      background: selectedId === m.id ? 'var(--cth-paper-200, #e5e7eb)' : 'var(--cth-paper-50, #fff)',
                      boxShadow: 'inset 0 0 0 1px var(--cth-ink-300)', display: 'flex', flexDirection: 'column', gap: 4
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: statusColor(m.status) }} />
                      <span style={{ fontSize: 13, fontWeight: 600, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {m.isDirector ? '★ ' : ''}{m.name}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--cth-ink-500)' }}>{t(`org.status.${m.status}`, { defaultValue: m.status })}</span>
                    </div>
                    {m.role && <div style={{ fontSize: 11, color: 'var(--cth-ink-700)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.role}</div>}
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                      <select
                        aria-label={t('org.moveTo')}
                        value={m.departmentId && departments.some((d) => d.id === m.departmentId) ? m.departmentId : NONE}
                        onChange={(e) => void run(window.cth.hiveSetAgentDepartment(m.id, e.target.value === NONE ? null : e.target.value, false))}
                        style={{ ...input('auto'), fontSize: 11, flex: 1, minWidth: 0 }}
                      >
                        <option value={NONE}>{t('org.unassigned')}</option>
                        {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                      {dept && (
                        <button
                          type="button"
                          style={{ ...iconBtn, fontSize: 11, width: 'auto', padding: '0 6px' }}
                          title={m.isDirector ? t('org.removeDirector') : t('org.makeDirector')}
                          onClick={() => void run(window.cth.hiveSetAgentDepartment(m.id, dept.id, !m.isDirector))}
                        >{m.isDirector ? t('org.removeDirector') : t('org.makeDirector')}</button>
                      )}
                      <label title={t('org.webAccessHint')} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 11, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                        <input
                          type="checkbox"
                          checked={m.webAccess}
                          onChange={(e) => void run(window.cth.hiveSetAgentWebAccess(m.id, e.target.checked))}
                          style={{ width: 13, height: 13, margin: 0, cursor: 'pointer' }}
                        />
                        {t('org.webAccess')}
                      </label>
                    </div>
                  </div>
                </li>
              ))}
              {list.length === 0 && <li style={{ fontSize: 11, color: 'var(--cth-ink-500)', padding: '4px 2px' }}>{t('org.empty')}</li>}
            </ul>

            <footer style={{ padding: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <PixelButton variant="secondary" size="sm" onClick={() => addAgent(dept?.id ?? null, false)}>
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Icon name="plus" /> {t('org.addAgent')}</span>
              </PixelButton>
              {dept && !list.some((m) => m.isDirector) && (
                <PixelButton variant="ghost" size="sm" onClick={() => addAgent(dept.id, true)}>{t('org.addDirector')}</PixelButton>
              )}
            </footer>
          </section>
        ))}
      </div>
    </div>
  );
}

function statusColor(status: string): string {
  if (status === 'working') return '#16a34a';
  if (status === 'blocked') return '#dc2626';
  if (status === 'idle') return '#9ca3af';
  return '#ca8a04';
}

const iconBtn: React.CSSProperties = {
  width: 22, height: 22, padding: 0, border: 'none', borderRadius: 2, cursor: 'pointer',
  background: 'transparent', color: 'var(--cth-ink-700)', boxShadow: 'inset 0 0 0 1px var(--cth-ink-300)'
};

function input(width: number | string): React.CSSProperties {
  return {
    width, height: 28, padding: '0 8px', fontSize: 12, borderRadius: 2, border: 'none',
    background: 'var(--cth-paper-50, #fff)', color: 'var(--cth-ink-900)', boxShadow: 'inset 0 0 0 1px var(--cth-ink-300)'
  };
}

function chip(active: boolean, color: string): React.CSSProperties {
  return {
    padding: '4px 10px', fontSize: 12, borderRadius: 12, cursor: 'pointer', border: 'none',
    background: active ? color : 'var(--cth-paper-100)', color: active ? '#fff' : 'var(--cth-ink-900)',
    boxShadow: `inset 0 0 0 1px ${color}`
  };
}
