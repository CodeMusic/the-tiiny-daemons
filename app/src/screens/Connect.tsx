// First launch, and pairing again: the address and the code, what went wrong and what to do, then what was found. All words DRAFT.
import { useState } from 'react';
import { AccessibilityInfo, Keyboard } from 'react-native';

import { cleanAddress } from '../net/address';
import { ConnectError, findModels, pair, type ConnectKind, type Gateway, type Model, type PhoneKind } from '../net/gateway';
import { Button, Field, Notice, Page, Rows, Small, Title, Words } from './parts';

export type Paired = { url: string, key: string, kind: PhoneKind };

type Props = {
  address: string;
  notice: string | null;
  /** Keeps what pairing gave; the code is spent, so this comes before anything else is tried. */
  onPaired: (paired: Paired) => Promise<Gateway>;
  onDone: () => void;
  onCancel: (() => void) | null;
};
type Wrong = { title: string, what: string, field?: 'address' | 'code' };
type Found = { models: Model[], warning: string | null };

const WRONG: Record<ConnectKind, Omit<Wrong, 'what'>> = {
  'not-found': { title: 'Address not found', field: 'address' },
  'not-gateway': { title: 'Not a gateway', field: 'address' },
  'bad-code': { title: 'Code not accepted', field: 'code' },
  'tiiny-away': { title: 'Tiiny not reached' },
};
const NAME_MAX = 40; // the gateway keeps no more

export function Connect({ address: before, notice, onPaired, onDone, onCancel }: Props) {
  const [address, setAddress] = useState(before);
  const [code, setCode] = useState('');
  const [name, setName] = useState('iPhone');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [found, setFound] = useState<Found | null>(null);

  const fail = (w: Wrong) => {
    setWrong(w);
    AccessibilityInfo.announceForAccessibility(`${w.title}. ${w.what}`);
  };

  const connect = async () => {
    Keyboard.dismiss();
    setWrong(null);
    const clean = cleanAddress(address);
    if ('error' in clean) return fail({ title: 'Check the address', what: clean.error, field: 'address' });
    setBusy(true);
    try {
      const got = await pair(clean.url, code, name.trim() || 'iPhone');
      const gateway = await onPaired({ url: clean.url, ...got });
      try {
        setFound({ models: await findModels(gateway), warning: null });
      } catch (e) {
        // Paired all the same: the Tiiny may be on again later.
        setFound({ models: [], warning: (e instanceof ConnectError && e.kind === 'tiiny-away' ? e : new ConnectError('tiiny-away')).message });
      }
    } catch (e) {
      if (e instanceof ConnectError) fail({ ...WRONG[e.kind], what: e.message });
      else fail({ title: 'Not kept', what: "This iPhone couldn't keep its key. Make a new code on your home computer, and try again." });
    } finally {
      setBusy(false);
    }
  };

  if (found) return <Connected {...found} onDone={onDone} />;
  return (
    <Page>
      <Title>Tiiny Daemons</Title>
      <Words>Connect to the gateway on your home computer, and through it to your Tiiny.</Words>
      {notice && !wrong && <Notice title="Pair again" tone="warn">{notice}</Notice>}
      {wrong && <Notice title={wrong.title}>{wrong.what}</Notice>}
      <Field
        label="Address" wrong={wrong?.field === 'address'} value={address} onChangeText={setAddress} editable={!busy}
        placeholder="https://name.example.com" keyboardType="url" autoCapitalize="none" autoComplete="off"
      />
      <Field
        label="Pairing code" wrong={wrong?.field === 'code'} value={code} onChangeText={setCode} editable={!busy}
        placeholder="ABCD-2345" autoCapitalize="characters" autoComplete="off" onSubmitEditing={connect}
      />
      <Field label="This phone's name" value={name} onChangeText={setName} editable={!busy} maxLength={NAME_MAX} />
      <Button label={busy ? 'Connecting' : 'Connect'} busy={busy} disabled={!address.trim() || !code.trim()} onPress={connect} />
      {onCancel && <Button plain label="Cancel" disabled={busy} onPress={onCancel} />}
      <Small>Unofficial: not made by, or connected with, Tiiny AI.</Small>
    </Page>
  );
}

function Connected({ models, warning, onDone }: Found & { onDone: () => void }) {
  return (
    <Page>
      <Title>Connected</Title>
      {warning && <Notice title={WRONG['tiiny-away'].title} tone="warn">{warning}</Notice>}
      {!warning && <Words>{models.length ? 'These models are on your Tiiny:' : 'Your Tiiny has no models on it yet.'}</Words>}
      {models.length > 0 && (
        <Rows rows={models.map((m) => ({ name: m.display_name || m.id, ...(m.status === 'running' ? { note: 'Loaded', good: true } : {}) }))} />
      )}
      <Button label="Continue" onPress={onDone} />
    </Page>
  );
}
