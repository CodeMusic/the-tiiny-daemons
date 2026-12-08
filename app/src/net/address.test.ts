import { describe, expect, it } from 'vitest';
import { cleanAddress } from './address';

const gives = (raw: string, url: string) => expect(cleanAddress(raw), raw).toEqual({ url });
const refuses = (raw: string) => expect(cleanAddress(raw), raw).toHaveProperty('error');

describe('cleanAddress', () => {
  it('connects however it was pasted', () => {
    gives(' a.example/ ', 'https://a.example');
    gives('https://a.example/v1', 'https://a.example');
    gives('https://a.example/v1/', 'https://a.example');
    gives('a.example/v1//', 'https://a.example');
    gives('https://a.example/health', 'https://a.example');
    gives('https:// a.example', 'https://a.example');
    gives('​https://a.example \n', 'https://a.example');
    gives('<https://a.example>', 'https://a.example');
    gives('HTTPS://A.Example', 'https://a.example');
    gives('a.example:8443', 'https://a.example:8443');
    gives('https://a.example/home/v1?x=1#y', 'https://a.example/home');
  });

  it('takes plain http only for this very machine, where the simulator finds a gateway', () => {
    gives('localhost:4710/', 'http://localhost:4710');
    gives('http://localhost:4710', 'http://localhost:4710');
    gives('http://127.0.0.1:4710/v1', 'http://127.0.0.1:4710');
    gives('127.0.0.1:4710', 'http://127.0.0.1:4710');
  });

  it('uses https for any other with no scheme, at home too', () => {
    gives('8.8.8.8', 'https://8.8.8.8');
    gives('192.168.1.5', 'https://192.168.1.5');
    gives('100.64.0.1', 'https://100.64.0.1');
    gives('My-Mac.local:4710', 'https://my-mac.local:4710');
  });

  it('refuses plain http anywhere else, and says what to do', () => {
    refuses('http://a.example');
    for (const at of ['192.168.1.5:4710', '10.0.0.2', '172.16.0.1', '100.64.0.1', 'my-mac.local:4710', '128.0.0.1', '127.0.0.1.evil.example']) refuses(`http://${at}`);
    refuses('http://192.168.1.5.evil.example');
    refuses('http://local');
    refuses('http://evillocal');
    const got = cleanAddress('http://a.example');
    expect('error' in got && got.error).toMatch(/https/);
    for (const raw of ['http://192.168.1.5:4710', 'hello']) expect(JSON.stringify(cleanAddress(raw))).not.toMatch(/at home|192/);
  });

  it('refuses what is not an address', () => {
    for (const raw of ['', '   ', '/', 'https://', 'hello', 'ftp://a.example', 'javascript:alert(1)', 'http://192.168.1.5@evil.example',
      'https://me:pw@a.example', 'https://evil.example\\@192.168.1.5', 'http://192.168.1', 'http://010.0.0.1', 'http://192.168.1.256',
      'http://0x7f.1', 'https://a..example', 'https://-a.example', 'https://a.example:0', 'https://a.example:99999', 'https://a.example:x',
      'https://a.example/..', 'https://a.example/a/%2e%2e']) refuses(raw);
  });
});
