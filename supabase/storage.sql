-- Bucket privado para archivos de la biblioteca (PDF, MIDI, MusicXML, audio, video, imágenes).
-- Ruta de cada objeto: {church_id}/{song_id}/{file_id}-{nombre}
-- Ejecutar después de schema.sql. (Usa el esquema storage propio de Supabase.)

insert into storage.buckets (id, name, public, file_size_limit)
values ('library', 'library', false, 1073741824)
on conflict (id) do nothing;

drop policy if exists library_read on storage.objects;
create policy library_read on storage.objects for select to authenticated using (
  bucket_id = 'library' and public.level(((storage.foldername(name))[1])::uuid, 'library') >= 1);

drop policy if exists library_write on storage.objects;
create policy library_write on storage.objects for insert to authenticated with check (
  bucket_id = 'library' and public.level(((storage.foldername(name))[1])::uuid, 'library') >= 2);

drop policy if exists library_delete on storage.objects;
create policy library_delete on storage.objects for delete to authenticated using (
  bucket_id = 'library' and public.level(((storage.foldername(name))[1])::uuid, 'library') >= 2);
