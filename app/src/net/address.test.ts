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

  it('keeps plain http for a home address, and takes it when no scheme was typed', () => {
    gives('http://192.168.1.5:4710', 'http://192.168.1.5:4710');
    gives('192.168.1.5:4710', 'http://192.168.1.5:4710');
    gives('http://10.0.0.2', 'http://10.0.0.2');
    gives('http://172.16.0.1', 'http://172.16.0.1');
    gives('http://172.31.255.1', 'http://172.31.255.1');
    gives('http://100.64.0.1', 'http://100.64.0.1');
    gives('http://100.127.255.1', 'http://100.127.255.1');
    gives('localhost:4710/', 'http://localhost:4710');
    gives('http://127.0.0.1:4710/v1', 'http://127.0.0.1:4710');
    gives('My-Mac.local:4710', 'http://my-mac.local:4710');
    gives('https://192.168.1.5', 'https://192.168.1.5');
  });

  it('uses https for a public address with no scheme', () => {
    gives('8.8.8.8', 'https://8.8.8.8');
    gives('172.32.0.1', 'https://172.32.0.1');
    gives('100.128.0.1', 'https://100.128.0.1');
  });

  it('refuses plain http anywhere else, and says what to do', () => {
    refuses('http://a.example');
    refuses('http://172.15.0.1');
    refuses('http://172.32.0.1');
    refuses('http://100.63.255.255');
    refuses('http://100.128.0.1');
    refuses('http://192.168.1.5.evil.example');
    refuses('http://local');
    refuses('http://evillocal');
    const got = cleanAddress('http://a.example');
    expect('error' in got && got.error).toMatch(/https/);
  });

  it('refuses what is not an address', () => {
    for (const raw of ['', '   ', '/', 'https://', 'hello', 'ftp://a.example', 'javascript:alert(1)', 'http://192.168.1.5@evil.example',
      'https://me:pw@a.example', 'https://evil.example\\@192.168.1.5', 'http://192.168.1', 'http://010.0.0.1', 'http://192.168.1.256',
      'http://0x7f.1', 'https://a..example', 'https://-a.example', 'https://a.example:0', 'https://a.example:99999', 'https://a.example:x',
      'https://a.example/..', 'https://a.example/a/%2e%2e']) refuses(raw);
  });
});
