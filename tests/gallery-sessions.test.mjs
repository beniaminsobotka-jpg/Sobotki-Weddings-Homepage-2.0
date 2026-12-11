import { test } from 'node:test';
import assert from 'node:assert/strict';
import adminHandler from '../api/admin-galleries.js';
import downloadHandler from '../api/gallery-full-resolution-download.js';
import favoritesHandler from '../api/gallery-favorites.js';
import galleryHandler from '../api/gallery.js';
import photoHandler from '../api/gallery-photo.js';
import { createAdminSessionCookie } from '../server/gallery-admin-auth.js';

const social = 'https://www.dropbox.com/scl/fo/social-id/code?rlkey=social-key';
const full = 'https://www.dropbox.com/scl/fo/full-id/code?rlkey=full-key';
const name = 'Zdjęcie Łódź.jpg';

const call = async (handler, { query = {}, body, cookie } = {}) => {
  const result = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; return this; },
    status(code) { this.code = code; return this; },
    end(payload) { this.payload = payload; },
    redirect(code, location) { this.code = code; this.location = location; },
  };
  await handler({ method: body ? 'POST' : 'GET', query, body, headers: { cookie } }, result);
  return result;
};

test('a session uses two shared folders, keeping thumbnails and downloads scoped to their respective links', async (t) => {
  process.env.DROPBOX_ACCESS_TOKEN = 'test-token';
  process.env.GALLERY_ADMIN_SESSION_SECRET = 'test-session-secret';
  process.env.GALLERY_ADMIN_PASSWORD = 'test-password';
  const cookie = createAdminSessionCookie().split(';')[0];
  let registry = { galleries: [] };

  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/files/download')) return Response.json(registry);
    if (url.endsWith('/files/upload')) {
      registry = JSON.parse(options.body);
      return Response.json({});
    }
    if (url.endsWith('/files/get_metadata')) return Response.json({ '.tag': 'folder' });
    if (url.endsWith('/files/list_folder')) {
      const arg = JSON.parse(options.body);
      if (arg.shared_link) {
        assert.equal(arg.path, '');
        assert.ok([social, full].includes(arg.shared_link.url));
        if (arg.limit !== 1) assert.equal(arg.shared_link.url, social);
        return Response.json({ entries: [{ '.tag': 'file', name, rev: 'test-rev', id: 'id:test' }], has_more: false });
      }
      return Response.json({ entries: [], has_more: false });
    }
    if (url.endsWith('/files/get_thumbnail_v2')) {
      const { resource } = JSON.parse(options.headers['Dropbox-API-Arg']);
      assert.deepEqual(resource, { '.tag': 'link', link: { url: social, path: `/${name}` } });
      return new Response(Uint8Array.of(255, 216, 255));
    }
    throw new Error(`Unexpected request ${url}`);
  });

  const save = (sharedLinks, originalSlug = '') => call(adminHandler, {
    cookie, body: { action: 'save_session', gallery: { sharedLinks, originalSlug } },
  });
  assert.equal((await save({ social, full: 'https://dropbox.com.example.org/scl/fo/id/key' })).code, 400);
  assert.equal((await save({ social, full: social + '&dl=1' })).code, 400);

  const created = await save({ social: social + '&dl=0&st=tracking', full });
  assert.equal(created.code, 200, created.payload);
  const { slug, kind, sharedLinks } = JSON.parse(created.payload).galleries[0];
  assert.equal(kind, 'sessions');
  assert.match(slug, /^sesja-[a-f0-9]+$/);
  assert.deepEqual(sharedLinks, { social, full });
  const edited = await save({ social, full }, slug);
  assert.equal(edited.code, 200, edited.payload);
  assert.equal(registry.galleries.length, 1);
  assert.equal(registry.galleries[0].slug, slug);

  const publicGallery = await call(galleryHandler, { query: { slug } });
  assert.equal(publicGallery.code, 200);
  assert.ok(!publicGallery.payload.includes('rlkey'));
  const { gallery, photos } = JSON.parse(publicGallery.payload);
  assert.equal(gallery.fullResolutionAvailable, true);
  assert.deepEqual(gallery.segments, []);
  assert.equal(photos[0].name, name);
  const photo = await call(photoHandler, { query: { slug, name } });
  assert.equal(photo.code, 200, photo.payload);
  assert.equal(photo.headers['Content-Type'], 'image/jpeg');
  assert.equal((await call(photoHandler, { query: { slug, name: '../inne.jpg' } })).code, 404);

  for (const [source, link] of [['full', full], ['social', social]]) {
    const download = await call(downloadHandler, { query: { slug, source } });
    assert.equal(download.code, 302);
    assert.equal(download.location, link + '&dl=1');
  }
  assert.equal((await call(favoritesHandler, { query: { slug } })).code, 404);
  assert.equal((await call(adminHandler, { cookie, body: { action: 'set_active', slug, active: false } })).code, 200);
  assert.equal((await call(galleryHandler, { query: { slug } })).code, 404);
});
