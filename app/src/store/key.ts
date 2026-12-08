// This phone's key to the gateway: in the iPhone's keychain, on this phone alone, and nowhere else.
import * as SecureStore from 'expo-secure-store';

const NAME = 'gateway-key';
const HOW = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const loadKey = (): Promise<string | null> => SecureStore.getItemAsync(NAME, HOW);
export const saveKey = (key: string): Promise<void> => SecureStore.setItemAsync(NAME, key, HOW);
export const forgetKey = (): Promise<void> => SecureStore.deleteItemAsync(NAME, HOW);
