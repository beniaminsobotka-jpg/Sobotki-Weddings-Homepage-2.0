import { test } from 'node:test';
import assert from 'node:assert/strict';
import adminHandler from '../api/admin-galleries.js';
import adminPhotoHandler from '../api/admin-gallery-photo.js';
import downloadHandler from '../api/gallery-full-resolution-download.js';
import favoritesHandler from '../api/gallery-favorites.js';
import galleryHandler from '../api/gallery.js';
import photoHandler from '../api/gallery-photo.js';
import pageHandler from '../api/gallery-page.js';
import { createAdminSessionCookie } from '../server/gallery-admin-auth.js';

const social = '/Galerie/SESJA Wizerunkowa – Social';
const full = '/Galerie/Sesja Wizerunkowa – Pełna';
const other = '/Galerie/Portrety';
const oldSocialLink = 'https://www.dropbox.com/scl/fo/social-id/code?rlkey=social-key';
const oldFullLink = 'https://www.dropbox.com/scl/fo/full-id/code?rlkey=full-key';
const name = 'Zdjęcie Łódź 2.jpg';
const laterName = 'Zdjęcie Łódź 10.jpg';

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

test('Sessions accepts matching Dropbox folders and preserves links for existing sessions until they are edited', async (t) => {
  process.env.DROPBOX_ACCESS_TOKEN = 'test-token';
  process.env.GALLERY_ADMIN_SESSION_SECRET = 'test-session-secret';
  process.env.GALLERY_ADMIN_PASSWORD = 'test-password';
  const cookie = createAdminSessionCookie().split(';')[0];
  const oldSlug = 'sesja-z-linkow';
  let registry = { galleries: [{
    slug: oldSlug, title: 'Sesja zdjęciowa', kind: 'sessions', active: true,
    sharedLinks: { social: oldSocialLink, full: oldFullLink },
  }] };

  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/index.html')) return new Response('<html><head><title>Test</title></head></html>');
    if (url.endsWith('/files/get_temporary_link')) {
      assert.equal(JSON.parse(options.body).path, `${social}/${name}`);
      return Response.json({ link: 'https://download.example.test/cover.jpg' });
    }
    if (url.endsWith('/files/download')) return Response.json(registry);
    if (url.endsWith('/files/upload')) {
      registry = JSON.parse(options.body);
      return Response.json({});
    }
    if (url.endsWith('/files/get_metadata')) return Response.json({ '.tag': 'folder' });
    if (url.endsWith('/files/list_folder')) {
      const arg = JSON.parse(options.body);
      const entries =
        arg.path === '/Galerie'
          ? [social, full, other].map(path => ({ '.tag': 'folder', name: path.split('/').at(-1), path_display: path }))
          : arg.path === full
            ? [{ '.tag': 'file', name: 'Oryginał.jpg', size: 900 }]
            : arg.path === social || arg.shared_link?.url === oldSocialLink
              ? [
                  { '.tag': 'file', name: laterName, id: 'id:later', size: 200, client_modified: '2026-12-11T12:05:00Z' },
                  { '.tag': 'file', name, rev: 'test-rev', id: 'id:test', size: 100, client_modified: '2026-12-11T12:00:00Z' },
                ]
              : [];
      return Response.json({ entries, has_more: false });
    }
    if (url.endsWith('/files/get_thumbnail_v2')) {
      const { resource } = JSON.parse(options.headers['Dropbox-API-Arg']);
      assert.deepEqual(resource, resource['.tag'] === 'link'
        ? { '.tag': 'link', link: { url: oldSocialLink, path: `/${name}` } }
        : { '.tag': 'path', path: `${social}/${name}` });
      return new Response(Uint8Array.of(255, 216, 255));
    }
    throw new Error(`Unexpected request ${url}`);
  });

  const save = (folder, fullResolutionFolder, originalSlug = '', title = 'Sesja w Łodzi') => call(adminHandler, {
    cookie, body: { action: 'save_session', gallery: { folder, fullResolutionFolder, originalSlug, title } },
  });
  assert.equal((await save(social, other)).code, 400);
  assert.equal((await save(social, '/Poza-Galeriami/SESJA')).code, 400);
  assert.equal((await save(social, social)).code, 400);

  for (const [source, link] of [['full', oldFullLink], ['social', oldSocialLink]]) {
    const download = await call(downloadHandler, { query: { slug: oldSlug, source } });
    assert.equal(download.code, 302);
    assert.equal(download.location, link + '&dl=1');
  }
  assert.equal(JSON.parse((await call(galleryHandler, { query: { slug: oldSlug } })).payload).photos[0].name, name);

  assert.equal((await save(social, full, '', '  ')).code, 400);
  const oldRenamed = await save('', '', oldSlug, 'Sesja z linków');
  assert.equal(oldRenamed.code, 200, oldRenamed.payload);
  assert.deepEqual(registry.galleries[0].sharedLinks, { social: oldSocialLink, full: oldFullLink });
  const oldCoverPhoto = await call(adminPhotoHandler, { cookie, query: { slug: oldSlug, name } });
  assert.equal(oldCoverPhoto.code, 200, oldCoverPhoto.payload);

  const created = await save(social, full);
  assert.equal(created.code, 200, created.payload);
  const { slug, kind, folder, fullResolutionFolder } = JSON.parse(created.payload).galleries[0];
  assert.equal(kind, 'sessions');
  assert.match(slug, /^sesja-[a-f0-9]+$/);
  assert.equal(folder, social);
  assert.equal(fullResolutionFolder, full);

  const edited = await save(social, full, oldSlug);
  assert.equal(edited.code, 200, edited.payload);
  assert.equal(registry.galleries.length, 2);
  assert.equal(registry.galleries[0].slug, oldSlug);
  assert.equal(registry.galleries[0].sharedLinks, undefined);

  const setCover = (photoName) => call(adminHandler, {
    cookie, body: { action: 'set_cover', slug, photoName },
  });
  assert.equal((await setCover('Oryginał.jpg')).code, 400);
  assert.equal((await setCover(name)).code, 200);

  const renamed = await save(social, full, slug, 'Ciążowa sesja Ani');
  assert.equal(renamed.code, 200, renamed.payload);
  assert.equal(registry.galleries.find((gallery) => gallery.slug === slug).coverPhoto, name);
  const page = await call(pageHandler, { query: { slug } });
  assert.equal(page.code, 200);
  assert.match(page.payload, /<title>Ciążowa sesja Ani/);

  const publicGallery = await call(galleryHandler, { query: { slug } });
  assert.equal(publicGallery.code, 200);
  assert.ok(!publicGallery.payload.includes('/Galerie'));
  const { gallery, photos } = JSON.parse(publicGallery.payload);
  assert.equal(gallery.title, 'Ciążowa sesja Ani');
  assert.equal(new URL(gallery.coverUrl, 'https://example.test').searchParams.get('name'), name);
  const hero = await call(photoHandler, { query: { slug, name, size: 'original' } });
  assert.equal(hero.code, 302);
  assert.equal(hero.location, 'https://download.example.test/cover.jpg');
  assert.equal(gallery.fullResolutionAvailable, true);
  assert.deepEqual(gallery.segments, []);
  assert.deepEqual(photos.map((photo) => photo.name), [name, laterName]);
  const photo = await call(photoHandler, { query: { slug, name } });
  assert.equal(photo.code, 200, photo.payload);
  assert.equal(photo.headers['Content-Type'], 'image/jpeg');
  assert.equal((await call(photoHandler, { query: { slug, name: '../inne.jpg' } })).code, 404);

  for (const [source, photoCount, totalBytes] of [['full', 1, 900], ['social', 2, 300]]) {
    const download = await call(downloadHandler, { query: { slug, source, prepare: '1' } });
    assert.equal(download.code, 200, download.payload);
    assert.deepEqual(JSON.parse(download.payload), { photoCount, totalBytes });
  }
  assert.equal((await save(full, social, slug, 'Ciążowa sesja Ani')).code, 200);
  assert.equal(registry.galleries.find((gallery) => gallery.slug === slug).coverPhoto, '');
  assert.equal((await call(favoritesHandler, { query: { slug } })).code, 404);
  assert.equal((await call(adminHandler, { cookie, body: { action: 'set_active', slug, active: false } })).code, 200);
  assert.equal((await call(galleryHandler, { query: { slug } })).code, 404);
});
