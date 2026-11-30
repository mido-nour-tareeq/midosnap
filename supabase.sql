-- Mido Snap: runs on the same Supabase project as Mido Face (shares profiles, friendships, blocks, reports)
create or replace function public.are_friends(a uuid, b uuid) returns boolean language sql security definer stable set search_path=public as $$
 select exists(select 1 from friendships where status='accepted' and ((requester_id=a and addressee_id=b) or (requester_id=b and addressee_id=a))) $$;
create or replace function public.is_blocked(a uuid, b uuid) returns boolean language sql security definer stable set search_path=public as $$
 select exists(select 1 from blocks where (blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a)) $$;
create or replace function public.can_snap(rid uuid) returns boolean language sql security definer stable set search_path=public as $$
 select public.is_active() and public.are_friends(auth.uid(), rid) and not public.is_blocked(auth.uid(), rid) $$;

create table if not exists public.snaps(
  id bigint generated always as identity primary key,
  sender_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('photo','video','text')),
  path text, body text not null default '' check (char_length(body)<=500),
  fx text not null default 'none' check (fx in ('none','bw','warm','cool','vivid','fade')),
  created_at timestamptz not null default now(),
  viewed_at timestamptz,
  check (kind='text' or path is not null or viewed_at is not null));
create index if not exists snaps_rcpt on public.snaps(recipient_id, created_at desc);
create table if not exists public.stories(
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('photo','video')),
  path text not null, body text not null default '' check (char_length(body)<=200),
  fx text not null default 'none' check (fx in ('none','bw','warm','cool','vivid','fade')),
  created_at timestamptz not null default now());
create index if not exists stories_user on public.stories(user_id, created_at desc);
create table if not exists public.story_views(
  story_id bigint not null references public.stories(id) on delete cascade,
  viewer_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  primary key(story_id, viewer_id));
alter table public.reports add column if not exists story_id bigint references public.stories(id) on delete cascade;
alter table public.reports add column if not exists reported_user uuid references public.profiles(id) on delete cascade;
alter table public.snaps enable row level security;
alter table public.stories enable row level security;
alter table public.story_views enable row level security;

create policy "snaps read" on public.snaps for select to authenticated using (sender_id=auth.uid() or recipient_id=auth.uid());
create policy "snaps insert" on public.snaps for insert to authenticated with check (sender_id=auth.uid() and viewed_at is null and public.can_snap(recipient_id));
create policy "snaps delete" on public.snaps for delete to authenticated using (sender_id=auth.uid());
create or replace function public.open_snap(sid bigint) returns void language sql security definer set search_path=public as $$
 update snaps set viewed_at=coalesce(viewed_at,now()) where id=sid and recipient_id=auth.uid() $$;
create or replace function public.finish_snap(sid bigint) returns void language sql security definer set search_path=public as $$
 update snaps set viewed_at=coalesce(viewed_at,now()), path=null, body=case when kind='text' then '' else body end where id=sid and recipient_id=auth.uid() $$;
create or replace function public.story_ok(owner uuid) returns boolean language sql security definer stable set search_path=public as $$
 select owner=auth.uid() or (public.are_friends(auth.uid(),owner) and not public.is_blocked(auth.uid(),owner)) or public.is_admin() $$;
create policy "stories read" on public.stories for select to authenticated using (user_id=auth.uid() or (created_at > now()-interval '24 hours' and public.story_ok(user_id)));
create policy "stories insert" on public.stories for insert to authenticated with check (user_id=auth.uid() and public.is_active());
create policy "stories delete" on public.stories for delete to authenticated using (user_id=auth.uid() or public.is_admin());
create policy "sv insert" on public.story_views for insert to authenticated with check (viewer_id=auth.uid() and exists(select 1 from stories s where s.id=story_id));
create policy "sv read" on public.story_views for select to authenticated using (viewer_id=auth.uid() or exists(select 1 from stories s where s.id=story_id and s.user_id=auth.uid()));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('snaps','snaps',false,2097152,array['image/jpeg','video/webm','video/mp4']) on conflict (id) do nothing;
create policy "snaps obj insert" on storage.objects for insert to authenticated with check (bucket_id='snaps' and (storage.foldername(name))[1]=auth.uid()::text and public.is_active());
create policy "snaps obj delete" on storage.objects for delete to authenticated using (bucket_id='snaps' and ((storage.foldername(name))[1]=auth.uid()::text or exists(select 1 from public.snaps s where s.path=name and s.recipient_id=auth.uid())));
create policy "snaps obj read" on storage.objects for select to authenticated using (bucket_id='snaps' and ((storage.foldername(name))[1]=auth.uid()::text
  or exists(select 1 from public.snaps s where s.path=name and s.recipient_id=auth.uid())
  or exists(select 1 from public.stories s where s.path=name and s.created_at > now()-interval '24 hours')));

revoke all on function public.open_snap(bigint), public.finish_snap(bigint), public.are_friends(uuid,uuid), public.is_blocked(uuid,uuid), public.can_snap(uuid), public.story_ok(uuid) from public, anon;
grant execute on function public.open_snap(bigint), public.finish_snap(bigint), public.can_snap(uuid), public.story_ok(uuid), public.are_friends(uuid,uuid), public.is_blocked(uuid,uuid) to authenticated;
grant select, insert, delete on public.snaps, public.stories to authenticated;
grant select, insert on public.story_views to authenticated;
grant select, insert, delete on public.reports to authenticated;
-- server-side cleanup of anything older than 24h (needs pg_cron; the app also cleans up by itself)
create or replace function public.purge_old() returns void language plpgsql security definer set search_path=public as $$
begin
  delete from storage.objects where bucket_id='snaps' and created_at < now()-interval '25 hours';
  delete from snaps where created_at < now()-interval '25 hours';
  delete from stories where created_at < now()-interval '25 hours';
end $$;
revoke all on function public.purge_old() from public, anon, authenticated;
