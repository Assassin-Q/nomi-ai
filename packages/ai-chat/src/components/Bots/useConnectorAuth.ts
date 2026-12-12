import { t } from '@nomi-ai/ui';
import { useEffect, useState } from 'react';

import { api, hasTransport } from '../../services/api';

type Account = Awaited<ReturnType<typeof api.connections.list>>[number];
type Detection = Awaited<ReturnType<typeof api.connections.detect>>['gh'];
interface Source {
  value: string;
  label: string;
  login: string;
  host: string;
  id?: string;
  wideScopes?: string[];
}

// Applications & Accounts currently exposes GitHub; never treat unrelated credentials as compatible.
export function useConnectorAuth(enabled: boolean) {
  const [result, setResult] = useState<{ revision: number; accounts: Account[]; gh?: Detection }>();
  const [picked, setPicked] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  useEffect(() => {
    if (!enabled || !hasTransport()) return;
    let stale = false;
    void Promise.allSettled([
      api.connections.list(),
      api.connections.detect({ host: 'github.com' }),
    ]).then(([list, local]) => {
      if (stale) return;
      setResult({
        revision,
        accounts:
          list.status === 'fulfilled' ? list.value.filter((a) => a.provider === 'github') : [],
        gh: local.status === 'fulfilled' ? local.value.gh : undefined,
      });
    });
    const off = api.on('connections.changed', refresh);
    return () => {
      stale = true;
      off();
    };
  }, [enabled, revision]);
  const loading = enabled && hasTransport() && result?.revision !== revision;
  const accounts = result?.accounts ?? [];
  const gh = result?.gh;
  const active = gh?.accounts.find(
    (a) => a.host === 'github.com' && a.active && a.state === 'success',
  );
  const local = accounts.find((a) => a.auth.kind === 'cli-login' && a.auth.host === 'github.com');
  const mismatch = !!local && !!active && local.account?.login !== active.login;
  const sources: Source[] = [];
  if (active && !mismatch && (!local || local.status === 'ok')) {
    sources.push({
      value: 'gh:' + active.login,
      label: t('ui.bots.auth-gh', active.login),
      login: active.login,
      host: active.host,
      id: local?.id,
      wideScopes: active.wideScopes,
    });
  }
  for (const a of accounts) {
    if (a.status !== 'ok' || !a.account || a === local) continue;
    sources.push({
      value: 'app:' + a.id,
      label: a.label + ' · ' + (a.auth.kind === 'cli-login' ? 'gh' : 'Token') + ' · ' + a.auth.host,
      login: a.account.login,
      host: a.auth.host,
      id: a.id,
      wideScopes: a.wideScopes,
    });
  }
  const preferred =
    sources[0]?.value.startsWith('gh:') || sources.length === 1 ? sources[0]?.value : undefined;
  const value = picked || preferred || (sources.length === 0 ? 'manual' : '');
  const source = sources.find((a) => a.value === value);
  const manual = value === 'manual';
  const hint =
    mismatch || (local && local.status !== 'ok')
      ? t('ui.bots.auth-changed')
      : !gh
        ? t('ui.bots.auth-unavailable')
        : !gh.installed
          ? t('ui.providers-schedule.connection-gh-missing')
          : !active
            ? t('ui.providers-schedule.connection-gh-logged-out-host', 'github.com')
            : '';
  const resolve = async () => {
    if (manual) return {};
    if (!source) throw new Error(t('ui.bots.auth-changed'));
    let id = source.id;
    if (!id) {
      const added = await api.connections.addGithub({ mode: 'gh', host: source.host });
      if (added.account?.login !== source.login || added.auth.host !== source.host)
        throw new Error(t('ui.bots.auth-changed'));
      id = added.id;
    }
    return { appConnectionId: id, appLogin: source.login, appHost: source.host };
  };
  return {
    reset: () => {
      setPicked('');
      setResult(undefined);
      refresh();
    },
    loading,
    refresh,
    manual,
    source,
    hint,
    resolve,
    value: source || manual ? value : '',
    setPicked,
    options: [
      ...(!source && !manual ? [{ value: '', label: t('ui.bots.auth-select') }] : []),
      ...sources.map(({ value, label }) => ({ value, label })),
      { value: 'manual', label: t('ui.bots.auth-manual') },
    ],
  };
}
