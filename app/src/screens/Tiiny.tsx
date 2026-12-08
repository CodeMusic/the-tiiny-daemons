// The TIINY tab: how full it is, the models on it, the store, agents and connectors. All words DRAFT.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { nameOf } from '../chat/turns';
import type { Agent, Connector, Gateway, Model, Npu } from '../net/gateway';
import { answering, loadModel, removeModel, unloadModel, whyNot } from '../tiiny/actions';
import { listOf } from '../tiiny/list';
import { aboutModel, comingWords, kindOf, sizeOf, sizeWords, stateOf, type Offer, type State } from '../tiiny/models';
import { themed } from '../theme/use';
import { cancelDownload, roomFor, startDownload, type Progress } from '../voice/download';
import { Action } from './Bubble';
import { Bar, Button, confirm, Line, Notice, Page, Section, Small, Title } from './parts';
import { RoomSheet } from './RoomSheet';
import { StoreSheet } from './StoreSheet';
import { useDownloads } from './useDownloads';

const ORDER: State[] = ['loaded', 'loading', 'leaving', 'coming', 'failed', 'here'];

/** `owner`: this phone may change things. `up`: somebody is looking; otherwise nothing is asked of the Tiiny. */
export function Tiiny({ gateway, owner, up }: { gateway: Gateway, owner: boolean, up: boolean }) {
  const list = listOf(gateway);
  const look = useCallback((tell: () => void) => (up ? list.look(tell) : () => {}), [list, up]);
  const { models, at, wrong } = useSyncExternalStore(look, list.now);
  const [busy, setBusy] = useState<Record<string, string>>({}); // by model: what is being done to it
  const [store, setStore] = useState(false);
  const [room, setRoom] = useState<string | null>(null); // the model that room is wanted for
  const name = (id: string) => nameOf(models, id);

  const downloads = useDownloads(gateway, up, models, (id, how) => {
    if (how === 'failed') Alert.alert('Download stopped', `${name(id)} stopped downloading before it had finished.`);
  });
  const { npu, lookAtNpu } = useNpu(gateway, up, at);

  const away = !!wrong || !models;
  const off = away || !owner;

  /** Does it, showing so on its row; what goes wrong is said. */
  const run = async (id: string, doing: string, work: () => Promise<unknown>) => {
    if (busy[id]) return;
    setBusy((was) => ({ ...was, [id]: doing }));
    try {
      await work();
    } catch (e) {
      Alert.alert('Not done', whyNot(e));
    } finally {
      setBusy(({ [id]: _, ...rest }) => rest);
      lookAtNpu();
    }
  };

  const load = (id: string) => run(id, 'Loading', async () => {
    const [now, full] = await Promise.all([list.fresh(), gateway.npu().catch((): Npu => ({}))]);
    if (roomFor(full, now.find((m) => m.id === id) ?? { id }, now).fits) await loadModel(gateway, id);
    else setRoom(id);
  });

  const loadAnyway = (id: string) => {
    setRoom(null);
    run(id, 'Loading', () => loadModel(gateway, id));
  };

  const unload = (id: string) => run(id, 'Unloading', async () => {
    const full = await gateway.npu().catch(() => null);
    if (!full || answering(full, id)) {
      const what = full ? 'It is in the middle of answering. Unloading it will cut that answer off.' : "Your Tiiny couldn't say whether it is answering now. Unloading it would cut an answer off.";
      if (!await confirm(`Unload ${name(id)}?`, what, 'Unload', true)) return;
    }
    await unloadModel(gateway, id);
  });

  const remove = async (m: Model) => {
    const what = `It takes up ${sizeWords(sizeOf(m))} on your Tiiny. You can download it again later.`;
    if (await confirm(`Delete ${name(m.id)}?`, what, 'Delete', true)) await run(m.id, 'Deleting', () => removeModel(gateway, m.id));
  };

  const download = async (o: Pick<Offer, 'id' | 'name' | 'size'>) => {
    const what = `Its size: ${sizeWords(o.size)}. Your Tiiny downloads it by itself, so you can close this app meanwhile.`;
    if (!await confirm(`Download ${o.name}?`, what, 'Download')) return;
    await run(o.id, 'Starting', async () => {
      await startDownload(gateway, o.id);
      downloads.begun(o.id);
    });
  };

  const cancel = async (id: string, called: string) => {
    if (!await confirm('Stop this download?', `What has come of ${called} will be lost.`, 'Stop download', true)) return;
    await run(id, 'Stopping', async () => {
      if (!await cancelDownload(gateway, id)) Alert.alert('Nothing to stop', `${called} isn't downloading any more.`);
    });
  };

  const sorted = [...models ?? []].filter((m) => stateOf(m) !== 'absent').sort((a, b) => ORDER.indexOf(stateOf(a)) - ORDER.indexOf(stateOf(b)));
  return (
    <Page>
      <Title>Your Tiiny</Title>
      {!models && !wrong && <Small>Looking for your Tiiny.</Small>}
      {wrong && (
        <Notice title={wrong.status === 0 ? "Your home computer can't be reached" : "Your Tiiny can't be reached"} tone="warn">
          {models ? `This is how it was at ${clock(at)}.${owner ? ' Nothing can be changed until it is back.' : ''}` : 'What is on it will be shown here when it is back.'}
        </Notice>
      )}
      {models && npu && <Fullness npu={npu} />}

      {models && (
        <Section title="Models" note={owner ? null : 'This phone can chat. Only an owner phone can download, load or delete models.'}>
          {!sorted.length && <Line first name="No models yet" />}
          {sorted.map((m, i) => (
            <ModelRow
              key={m.id} model={m} name={name(m.id)} first={!i} doing={busy[m.id]} progress={downloads.progress[m.id]} owner={owner} off={off}
              onLoad={() => load(m.id)} onUnload={() => unload(m.id)} onDelete={() => remove(m)} onCancel={() => cancel(m.id, name(m.id))}
              onAgain={() => download({ id: m.id, name: name(m.id), size: sizeOf(m) })}
            />
          ))}
        </Section>
      )}
      {models && <Button plain={!owner} label={owner ? 'Get more models' : 'See the store'} disabled={away} onPress={() => setStore(true)} />}
      <Others gateway={gateway} up={up && !wrong} />

      <StoreSheet
        up={store && up} gateway={gateway} models={models} ids={downloads.ids} progress={downloads.progress} busy={busy} owner={owner} off={off}
        onDownload={download} onCancel={cancel} onClose={() => setStore(false)}
      />
      <RoomSheet id={up ? room : null} npu={npu} models={models ?? []} busy={busy} off={off} onUnload={unload} onLoad={loadAnyway} onClose={() => setRoom(null)} />
    </Page>
  );
}

/** Asked for along with each new list. */
function useNpu(gateway: Gateway, up: boolean, at: number) {
  const [npu, setNpu] = useState<Npu | null>(null);
  const lookAtNpu = useCallback(() => { gateway.npu().then(setNpu, () => {}); }, [gateway]);
  useEffect(() => { if (up && at) lookAtNpu(); }, [up, at, lookAtNpu]);
  return { npu, lookAtNpu };
}

function Fullness({ npu }: { npu: Npu }) {
  const styles = useStyles();
  const { mem_used_mb: used, mem_total_mb: total } = npu.devices?.[0] ?? {};
  if (used === undefined || !total) return null;
  const gb = (mb: number) => (mb / 1024).toFixed(1);
  const trouble = npu.npu?.status && npu.npu.status !== 'ready' ? npu.npu.status_message : null;
  return (
    <Section title="NPU" note="Loaded models share the NPU, the part of your Tiiny that thinks.">
      <View style={styles.full}>
        <View style={styles.ends}>
          <Text style={styles.name}>{Math.round((used / total) * 100)}% full</Text>
          <Text style={styles.soft}>{gb(used)} of {gb(total)} GB</Text>
        </View>
        <Bar label="How full the NPU is" fraction={used / total} />
        {trouble && <Text style={styles.soft}>{trouble}</Text>}
      </View>
    </Section>
  );
}

type RowProps = {
  model: Model, name: string, first: boolean, doing?: string, progress?: Progress, owner: boolean, off: boolean,
  onLoad: () => void, onUnload: () => void, onDelete: () => void, onCancel: () => void, onAgain: () => void,
};

function ModelRow({ model, name, first, doing, progress, owner, off, onLoad, onUnload, onDelete, onCancel, onAgain }: RowProps) {
  const styles = useStyles();
  const state = stateOf(model);
  const says: Record<State, string> = {
    absent: '', coming: comingWords(progress), here: 'Not loaded', loading: 'Loading…', loaded: 'Loaded', leaving: 'Unloading…', failed: 'Its download failed',
  };
  const act = owner && !doing;
  return (
    <View style={[styles.model, !first && styles.line]}>
      <Text style={styles.name}>{name}</Text>
      <Text style={styles.soft}>{aboutModel(kindOf(model.type), sizeOf(model), model.npu_usage)}</Text>
      <Text style={[styles.state, state === 'loaded' && !doing && styles.good]}>{doing ? `${doing}…` : says[state]}</Text>
      {state === 'coming' && typeof progress?.fraction === 'number' && <Bar label={`${name}, downloading`} fraction={progress.fraction} />}
      {act && (
        <View style={styles.actions}>
          {state === 'loaded' && <Action label="Unload" name={`Unload ${name}`} off={off} onPress={onUnload} />}
          {state === 'here' && <Action label="Load" name={`Load ${name}`} off={off} onPress={onLoad} />}
          {state === 'coming' && <Action label="Stop download" name={`Stop downloading ${name}`} off={off} onPress={onCancel} />}
          {state === 'failed' && <Action label="Download again" name={`Download ${name} again`} off={off} onPress={onAgain} />}
          {(state === 'here' || state === 'failed') && <Action bad label="Delete" name={`Delete ${name}`} off={off} onPress={onDelete} />}
        </View>
      )}
    </View>
  );
}

/** Agents and connectors: each with how it is, and no more. */
function Others({ gateway, up }: { gateway: Gateway, up: boolean }) {
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  useEffect(() => {
    if (!up) return;
    gateway.agents().then(setAgents, () => {});
    gateway.connectors().then(setConnectors, () => {});
  }, [gateway, up]);
  return (
    <>
      {agents && (
        <Section title="Agents" note="To add an agent, use TiinyOS.">
          {!agents.length && <Line first name="No agents" />}
          {agents.map((a, i) => <Line key={a.id} first={!i} name={a.name || a.id} note={capital(a.status || 'not known')} good={a.status === 'running'} />)}
        </Section>
      )}
      {connectors && (
        <Section title="Connectors" note="To connect one, use TiinyOS.">
          {!connectors.length && <Line first name="No connectors" />}
          {connectors.map((c, i) => <Line key={c.name} first={!i} name={capital(c.name)} note={c.connected ? 'Connected' : 'Not connected'} good={c.connected} />)}
        </Section>
      )}
    </>
  );
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const useStyles = themed((colour) => StyleSheet.create({
  full: { padding: 14, gap: 10 },
  ends: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  model: { paddingHorizontal: 14, paddingVertical: 12, gap: 4 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  name: { fontSize: 17, color: colour.text },
  soft: { fontSize: 15, color: colour.soft },
  state: { fontSize: 15, color: colour.soft },
  good: { color: colour.good },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 24 },
}));
