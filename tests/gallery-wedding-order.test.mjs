import { test } from 'node:test';
import assert from 'node:assert/strict';
import adminHandler from '../api/admin-galleries.js';
import galleryHandler from '../api/gallery.js';
import pageHandler from '../api/gallery-page.js';
import { createAdminSessionCookie } from '../server/gallery-admin-auth.js';

test('saved wedding segments set the public photo sequence and the cover URL survives the first refresh', async (t) => {
  process.env.DROPBOX_ACCESS_TOKEN = 'test-token';
  process.env.DROPBOX_APP_SECRET = 'test-secret';
  process.env.GALLERY_ADMIN_PASSWORD = 'test-admin';
  const gallery = {
    slug: 'slub-test', title: 'Para', folder: '/Galerie/Weddings Para',
    active: true, coverPhoto: 'Wesele 2.jpg', publicationConsent: 'granted',
  };
  let registry = { galleries: [gallery] };
  const names = ['Wesele 10.jpg', 'Mini Sesja 1.jpg', 'Wesele 2.jpg', 'Kościół 1.jpg'];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/index.html')) return new Response('<html><head><title>Test</title></head></html>');
    if (url.endsWith('/files/download')) return Response.json(registry);
    if (url.endsWith('/files/upload')) {
      registry = JSON.parse(options.body);
      return Response.json({});
    }
    if (url.endsWith('/files/get_metadata')) return Response.json({ '.tag': 'folder' });
    if (url.endsWith('/files/list_folder')) {
      const { path } = JSON.parse(options.body);
      const entries = path === gallery.folder
        ? names.map((name) => ({ '.tag': 'file', name, rev: 'test-rev' }))
        : path === '/Galerie'
          ? [{ '.tag': 'folder', name: 'Weddings Para', path_display: gallery.folder }]
          : [];
      return Response.json({ entries, has_more: false });
    }
    throw new Error(`Unexpected request ${url}`);
  });
  const call = async (handler, body) => {
    const response = {
      status(code) { this.code = code; return this; },
      setHeader() { return this; },
      end(data) { this.body = data; },
    };
    await handler({
      method: body ? 'POST' : 'GET', body,
      query: { slug: gallery.slug },
      headers: body ? { cookie: createAdminSessionCookie().split(';')[0] } : {},
    }, response);
    assert.equal(response.code, 200, response.body);
    return response.body;
  };
  const initial = JSON.parse(await call(galleryHandler));
  assert.equal(initial.gallery.segments[0].key, 'mini-sesja');

  const saved = JSON.parse(await call(adminHandler, {
    action: 'save',
    gallery: { ...gallery, originalSlug: gallery.slug, segmentOrder: ['wesele', 'mini-sesja'], selectionPin: '123456' },
  }));
  assert.equal(saved.galleries[0].selectionPinConfigured, true);
  const updated = JSON.parse(await call(galleryHandler));
  assert.deepEqual(updated.photos.map((photo) => photo.name), [
    'Wesele 2.jpg', 'Wesele 10.jpg', 'Mini Sesja 1.jpg', 'Kościół 1.jpg',
  ]);
  assert.deepEqual(updated.gallery.segments.map((segment) => segment.key), ['wesele', 'mini-sesja', 'kosciol']);

  const page = await call(pageHandler);
  const bootstrap = JSON.parse(page.match(/__SOBOTKI_GALLERY_BOOTSTRAP__=(\{.+?\});<\/script>/)[1]);
  assert.equal(bootstrap.coverUrl, updated.gallery.coverUrl);
  assert.equal(bootstrap.coverPreviewUrl, updated.gallery.coverPreviewUrl);
  assert.ok(page.includes(`href="${updated.gallery.coverUrl.replaceAll('&', '&amp;')}" fetchpriority="high"`));
});
