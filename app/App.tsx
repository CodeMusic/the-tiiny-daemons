// Which screen is showing: Connect until this phone is paired, "Do you play DAEMONS?" once, then the tabs.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, StatusBar, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { Gateway } from './src/net/gateway';
import { AskDaemons } from './src/screens/AskDaemons';
import { Connect, type Paired } from './src/screens/Connect';
import { Tabs } from './src/screens/Tabs';
import { keep } from './src/store/db';
import { forgetKey, loadKey, saveKey } from './src/store/key';
import { loadSettings, saveSettings, type Change } from './src/store/settings';
import { Themed, useColour } from './src/theme/use';

const ASKED = 'asked-daemons';
const REVOKED = 'Your gateway no longer knows this phone. Make a new code on your home computer, and pair it again.'; // DRAFT

export default function App() {
  const [settings, setSettings] = useState(() => loadSettings(keep));
  const [asked, setAsked] = useState(() => keep.get(ASKED) === 'yes');
  const [gateway, setGateway] = useState<Gateway | null>(null);
  const [ready, setReady] = useState(false);
  const [pairing, setPairing] = useState(false); // Connect stays up until it is done with, though a gateway is there by then
  const [notice, setNotice] = useState<string | null>(null);
  const [revokes, setRevokes] = useState(0);
  const current = useRef<Gateway | null>(null);

  const change = (part: Change) => {
    const now = loadSettings(keep);
    const next = { ...now, ...(typeof part === 'function' ? part(now) : part) };
    saveSettings(keep, next);
    setSettings(next);
  };

  const changeOrSay = (part: Change) => {
    try {
      change(part);
    } catch {
      Alert.alert('Not kept', "This iPhone couldn't keep that. Check that it has room left."); // DRAFT
    }
  };

  const open = useCallback((url: string, key: string): Gateway => {
    const use = (g: Gateway | null) => {
      current.current = g;
      setGateway(g);
    };
    const made: Gateway = new Gateway(url, key, {
      onRevoked: () => {
        if (current.current !== made) return; // an old pairing's last words must not undo a new one
        use(null);
        forgetKey().catch(() => {});
        setNotice(REVOKED);
        setPairing(true);
        setRevokes((n) => n + 1);
      },
    });
    use(made);
    return made;
  }, []);

  useEffect(() => {
    const { url } = loadSettings(keep);
    loadKey()
      .then((key) => {
        if (url && key) open(url, key);
      })
      .catch(() => {}) // a keychain that can't be read: pair again
      .finally(() => setReady(true));
  }, [open]);

  const paired = async ({ url, key, kind }: Paired): Promise<Gateway> => {
    setPairing(true);
    await forgetKey(); // first, so that one gateway's key can never be sent to another's address
    change({ url, kind });
    await saveKey(key);
    setNotice(null);
    return open(url, key);
  };

  const answered = (daemons: boolean) => {
    change({ daemons });
    keep.set(ASKED, 'yes');
    setAsked(true);
  };

  let screen = null;
  if (ready && (pairing || !gateway)) {
    screen = (
      <Connect
        key={revokes} // cut off while it says Connected, it starts again
        address={settings.url}
        notice={notice}
        onPaired={paired}
        onDone={() => setPairing(false)}
        onCancel={gateway ? () => setPairing(false) : null}
      />
    );
  } else if (ready && gateway && !asked) {
    screen = <AskDaemons onAnswer={answered} />;
  } else if (ready && gateway) {
    screen = <Tabs gateway={gateway} settings={settings} onChange={changeOrSay} onPairAgain={() => setPairing(true)} />;
  }
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <Themed settings={settings}>
        <StatusBar barStyle="default" />
        <Under>{screen}</Under>
      </Themed>
    </SafeAreaProvider>
  );
}

function Under({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1, backgroundColor: useColour().page }}>{children}</View>;
}
