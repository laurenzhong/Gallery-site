import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from './gallery-images.mjs';

const host = 'https://img.queenstown.top/gallery-v1';
const asset = 'b67816a862089958d1cfefa3aeb1d8fe3d2efd4a-4032x6048.jpg';
const print = `/assets/prints-v1/${asset}/480.951dde14585e.avif`;

test('public gallery image delivery and cache behavior', async t => {
  const edge = new Map();
  const r2 = new Map();
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.redirect, 'manual');
    requests.push({ url: String(url), accept: init.headers?.Accept });
    if (String(url).includes('503-')) return new Response(null, { status: 503 });
    if (String(url).includes('404-')) return new Response(null, { status: 404 });
    if (String(url).includes('301-')) return Response.redirect('https://www.queenstown.top/');
    if (String(url).includes('123-')) return new Response('<html>not a photo</html>');
    const type = init.headers?.Accept === 'image/webp' ? 'image/webp' : 'image/avif';
    const bytes = type === 'image/webp' ? 'webp' : 'avif';
    return new Response(init.method === 'HEAD' ? null : bytes, { headers: {
      'Content-Type': type, 'Content-Length': String(bytes.length),
    } });
  });
  globalThis.caches = { default: {
    match: async key => edge.get(key.url)?.clone(),
    put: async (key, response) => {
      edge.set(key.url, new Response(await response.arrayBuffer(), { headers: response.headers }));
    },
  } };
  t.after(() => { delete globalThis.caches; });
  const env = { PHOTOS: {
    get: async key => {
      const object = r2.get(key);
      return object && { ...object, body: new Response(object.bytes).body };
    },
    head: async key => r2.get(key),
    put: async (key, bytes, { httpMetadata }) => r2.set(key, { bytes, httpMetadata, size: bytes.byteLength }),
  } };
  async function read(path, init) {
    const writes = [];
    const response = await worker.fetch(new Request(host + path, init), env, { waitUntil: promise => writes.push(promise) });
    const bytes = await response.text();
    await Promise.all(writes);
    return { response, bytes };
  }

  await t.test('stores the existing static AVIF bytes and serves them from R2 and edge cache', async () => {
    const first = await read(print);
    assert.equal(first.response.headers.get('X-Gallery-Cache'), 'ORIGIN');
    assert.equal(first.bytes, 'avif');
    assert.equal(requests.at(-1).url, 'https://www.queenstown.top' + print);
    assert.equal((await read(print)).response.headers.get('X-Gallery-Cache'), 'EDGE');
    edge.clear();
    assert.equal((await read(print, { method: 'HEAD' })).bytes, '');
    const last = await read(print);
    assert.equal(last.response.headers.get('X-Gallery-Cache'), 'R2');
    assert.equal(last.bytes, first.bytes);
    assert.equal(requests.length, 1);
  });

  await t.test('CMS asset changes and explicit crops retain their origin URL and format negotiation', async () => {
    const newAsset = `/gallery-media/${'a'.repeat(40)}-3000x2000.jpg`;
    const suffix = '?w=640&q=82&auto=format&rect=0%2C0%2C1000%2C800';
    const original = `https://cdn.sanity.io/images/zj2ik922/production/${newAsset.split('/').at(-1)}${suffix}`;
    for (const accept of ['image/avif', 'image/webp']) {
      const result = await read(newAsset + suffix, { headers: { Accept: accept } });
      assert.equal(result.response.headers.get('Vary'), 'Accept');
      assert.equal(result.response.headers.get('Content-Type'), accept);
      assert.equal(result.response.headers.get('Access-Control-Allow-Origin'), '*');
      assert.deepEqual(requests.at(-1), { url: original, accept });
      assert.equal((await read(newAsset + suffix, { headers: { Accept: accept } })).response.headers.get('X-Gallery-Cache'), 'EDGE');
    }
  });

  await t.test('limits the route to public image paths and leaves upstream failures uncached', async () => {
    const before = requests.length;
    assert.equal((await read('/gallery-data/v2025-02-19/data/query/production')).response.status, 404);
    assert.equal((await read(`/gallery-media/${asset}?w=640&unexpected=1`)).response.status, 404);
    assert.equal((await read(print, { method: 'POST' })).response.status, 405);
    assert.equal(requests.length, before);
    for (const [width, status] of [[503, 503], [404, 404], [301, 503], [123, 502]]) {
      const url = `/assets/cover-${width}-123456789abc.avif`;
      assert.equal((await read(url)).response.status, status);
      assert.equal((await read(url)).response.headers.get('Cache-Control'), 'no-store');
    }
    assert.equal(requests.length, before + 8);
  });
});
