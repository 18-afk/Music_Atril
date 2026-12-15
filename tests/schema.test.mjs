// Corre supabase/schema.sql en PostgreSQL real (PGlite) y verifica la seguridad por iglesia (RLS).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const C = '00000000-0000-0000-0000-00000000000c';
let db;

// Simula lo que Supabase provee: esquema auth, auth.uid() y el rol authenticated.
const AUTH_STUB = `
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
grant usage on schema auth to authenticated;
`;

async function as(uid, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role;');
  }
}

before(async () => {
  db = new PGlite();
  await db.exec(AUTH_STUB);
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8')); // idempotente
  for (const [id, n] of [[A, 'Ana'], [B, 'Beto'], [C, 'Caro']]) {
    await as(id, 'insert into profiles (id, email, name) values ($1, $2, $3)', [id, `${n}@x.com`, n]);
  }
});

let church1, church2, song1;

test('crear iglesia agrega al creador como admin', async () => {
  church1 = (await as(A, `insert into churches (name) values ('Iglesia Uno') returning id`))[0].id;
  church2 = (await as(B, `insert into churches (name) values ('Iglesia Dos') returning id`))[0].id;
  const m = await as(A, 'select roles from memberships where church_id = $1', [church1]);
  assert.deepEqual(m[0].roles, ['admin']);
});

test('aislamiento: nadie ve iglesias ni canciones ajenas', async () => {
  song1 = (await as(A, `insert into songs (church_id, title, original_key, bpm) values ($1, 'Cuán grande es Él', 'D', 72) returning id`, [church1]))[0].id;
  assert.equal((await as(B, 'select * from songs')).length, 0);
  assert.equal((await as(B, 'select * from churches where id = $1', [church1])).length, 0);
  await assert.rejects(as(B, `insert into songs (church_id, title) values ($1, 'Intrusa')`, [church1]), /row-level security/);
  const upd = await as(B, `update songs set title = 'X', version = version + 1 where id = $1 returning id`, [song1]);
  assert.equal(upd.length, 0);
});

test('nadie puede auto-agregarse a una iglesia sin código', async () => {
  await assert.rejects(as(C, `insert into memberships (church_id, user_id, roles) values ($1, $2, '{admin}')`, [church1, C]), /row-level security/);
});

test('unirse con código respeta el rol y los usos', async () => {
  await as(A, `insert into invites (code, church_id, role, uses_left, expires_at) values ('ABCD-EFGH', $1, 'musico', 1, now() + interval '1 day')`, [church1]);
  await as(C, `select join_with_code('abcd-efgh')`);
  const r = await as(C, 'select roles from memberships where church_id = $1 and user_id = $2', [church1, C]);
  assert.deepEqual(r[0].roles, ['musico']);
  await assert.rejects(as(B, `select join_with_code('ABCD-EFGH')`), /no es válido/);
});

test('músico ve pero no edita ni borra; no puede cambiarse el rol', async () => {
  assert.equal((await as(C, 'select * from songs')).length, 1);
  assert.equal((await as(C, `update songs set bpm = 90, version = version + 1 where id = $1 returning id`, [song1])).length, 0);
  assert.equal((await as(C, 'delete from songs where id = $1 returning id', [song1])).length, 0);
  await assert.rejects(as(C, `update memberships set roles = '{admin}' where user_id = $1 and church_id = $2`, [C, church1]), /administrador|roles/);
  await as(C, `update memberships set instruments = '{Bajo}' where user_id = $1 and church_id = $2`, [C, church1]);
});

test('permisos configurables por iglesia', async () => {
  await as(A, `update churches set permissions = '{"musico":{"library":2}}' where id = $1`, [church1]);
  assert.equal((await as(C, `select level($1, 'library') as l`, [church1]))[0].l, 2);
  assert.equal((await as(C, `update songs set bpm = 74, version = version + 1 where id = $1 returning id`, [song1])).length, 1);
  await assert.rejects(as(C, `update churches set name = 'Hackeada' where id = $1 returning id`, [church1]).then((r) => { if (!r.length) throw new Error('row-level security'); }), /row-level security/);
});

test('control de versiones rechaza escrituras desactualizadas', async () => {
  const v = (await as(A, 'select version from songs where id = $1', [song1]))[0].version;
  await as(A, 'update songs set bpm = 76, version = $2 where id = $1', [song1, v + 1]);
  await assert.rejects(as(A, 'update songs set bpm = 80, version = $2 where id = $1', [song1, v + 1]), /conflict/);
});

test('validaciones de datos musicales', async () => {
  await assert.rejects(as(A, `insert into songs (church_id, title, original_key) values ($1, 'X', 'H')`, [church1]), /check/);
  await assert.rejects(as(A, `insert into songs (church_id, title, bpm) values ($1, 'X', 900)`, [church1]), /check/);
});

test('arreglos no pueden apuntar a canciones de otra iglesia', async () => {
  await assert.rejects(as(B, `insert into arrangements (song_id, church_id, name) values ($1, $2, 'Robado')`, [song1, church2]), /row-level security|violates/);
  await as(A, `insert into arrangements (song_id, church_id, name, key) values ($1, $2, 'Acústica', 'E')`, [song1, church1]);
});

test('atril: anotaciones personales privadas, compartidas solo con permiso', async () => {
  const doc = 'file:x';
  await as(A, `insert into stand_docs (id, church_id, name, pages) values ($1, $2, 'Partitura', '[{"id":"p1","src":"blank"}]')`, [doc, church1]);
  await assert.rejects(as(C, `update stand_docs set name = 'X', version = version + 1 where id = $1 returning id`, [doc]).then((r) => { if (!r.length) throw new Error('row-level security'); }), /row-level security/);
  // C (músico, con biblioteca 2 por la prueba anterior) anota en su capa personal
  await as(C, `insert into annotations (id, doc_id, page_id, church_id, scope, user_id, items) values ('a1', $1, 'p1', $2, 'personal', $3, '[]')`, [doc, church1, C]);
  await assert.rejects(as(C, `insert into annotations (id, doc_id, page_id, church_id, scope, user_id, items) values ('a2', $1, 'p1', $2, 'shared', null, '[]')`, [doc, church1]), /row-level security/);
  await assert.rejects(as(C, `insert into annotations (id, doc_id, page_id, church_id, scope, user_id, items) values ('a3', $1, 'p1', $2, 'personal', $3, '[]')`, [doc, church1, A]), /row-level security/);
  await as(A, `insert into annotations (id, doc_id, page_id, church_id, scope, user_id, items) values ('a4', $1, 'p1', $2, 'shared', null, '[{"type":"text"}]')`, [doc, church1]);
  assert.equal((await as(A, 'select id from annotations')).length, 1, 'el admin no ve las personales del músico');
  assert.equal((await as(C, 'select id from annotations order by id')).length, 2);
  assert.equal((await as(B, 'select id from annotations')).length, 0, 'otra iglesia no ve nada');
});

test('cifrados: por iglesia, uno por instrumento y arreglo, sin mezclar iglesias', async () => {
  const [arr] = await as(A, 'select id from arrangements where song_id = $1 order by created_at limit 1', [song1]);
  const [ch] = await as(A, `insert into charts (church_id, song_id, arrangement_id, instrument, source, key, origin)
    values ($1, $2, $3, 'Piano', '[G]Hola', '', '{"format":"pdf","method":"ocr","pending":1}') returning id, version`, [church1, song1, arr.id]);
  assert.equal(ch.version, 1);
  await assert.rejects(as(A, `insert into charts (church_id, song_id, arrangement_id, instrument) values ($1, $2, $3, 'piano')`, [church1, song1, arr.id]), /duplicate|unique/);
  await assert.rejects(as(A, `insert into charts (church_id, song_id, arrangement_id, key) values ($1, $2, $3, 'H')`, [church1, song1, arr.id]), /check/);
  await assert.rejects(as(A, `insert into charts (church_id, song_id, arrangement_id, source) values ($1, $2, $3, repeat('x', 200001))`, [church1, song1, arr.id]), /check/);
  assert.equal((await as(B, 'select id from charts')).length, 0, 'otra iglesia no ve cifrados');
  await assert.rejects(as(B, `insert into charts (church_id, song_id, arrangement_id) values ($1, $2, $3)`, [church2, song1, arr.id]), /row-level security|violates/);
  const [up] = await as(A, `update charts set source = '[D]Hola', version = version + 1 where id = $1 returning version`, [ch.id]);
  assert.equal(up.version, 2);
  // Compás sin indicar (importaciones que no lo dicen) y documentos como archivo.
  await as(A, `update songs set time_sig = '', version = version + 1 where id = $1`, [song1]);
  await assert.rejects(as(A, `update songs set time_sig = '4', version = version + 1 where id = $1`, [song1]), /check/);
  await as(A, `insert into files (church_id, song_id, kind, name, size, storage_path) values ($1, $2, 'document', 'cifrado.docx', 10, 'x')`, [church1, song1]);
});

test('ensayo: secciones por arreglo, solo editan quienes tienen permiso de ensayos', async () => {
  const [arr] = await as(A, 'select id from arrangements where song_id = $1 order by created_at limit 1', [song1]);
  const [r] = await as(A, `insert into rehearsal_setups (arrangement_id, church_id, song_id, sections, click_bpm, count_in)
    values ($1, $2, $3, '[{"start":0,"label":"Intro"},{"start":12.5,"label":"Coro"}]', 72, 1) returning version`, [arr.id, church1, song1]);
  assert.equal(r.version, 1);
  await assert.rejects(as(A, `update rehearsal_setups set click_bpm = 400, version = version + 1 where arrangement_id = $1`, [arr.id]), /check/);
  assert.equal((await as(C, 'select arrangement_id from rehearsal_setups')).length, 1, 'el músico lo ve');
  const upd = await as(C, `update rehearsal_setups set count_in = 2, version = version + 1 where arrangement_id = $1 returning arrangement_id`, [arr.id]);
  assert.equal(upd.length, 0, 'el músico no lo cambia');
  assert.equal((await as(B, 'select arrangement_id from rehearsal_setups')).length, 0, 'otra iglesia no lo ve');
  await assert.rejects(as(B, `insert into rehearsal_setups (arrangement_id, church_id, song_id) values ($1, $2, $3)`, [arr.id, church2, song1]), /row-level security|violates|duplicate/);
});

test('siempre queda al menos un administrador', async () => {
  await assert.rejects(as(A, `update memberships set roles = '{musico}' where user_id = $1 and church_id = $2`, [A, church1]), /al menos un administrador/);
  await as(A, `delete from churches where id = $1`, [church1]);
  assert.equal((await as(A, 'select * from songs')).length, 0);
});
