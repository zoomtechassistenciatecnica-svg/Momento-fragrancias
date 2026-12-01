create extension if not exists pgcrypto;

create table if not exists public.products (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  category text not null,
  sku text not null default '',
  price numeric(12,2) not null check (price >= 0),
  stock integer not null default 0 check (stock >= 0),
  image text,
  emoji text,
  created_at timestamptz not null default now()
);

create table if not exists public.kits (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  sku text not null,
  price numeric(12,2) not null check (price >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, sku)
);

create table if not exists public.kit_items (
  kit_id uuid not null references public.kits(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  primary key (kit_id, product_id)
);

create table if not exists public.sales (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sale_date timestamptz not null,
  customer text not null default 'Venda balcão',
  payment text not null,
  total numeric(12,2) not null check (total >= 0),
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.products enable row level security;
alter table public.kits enable row level security;
alter table public.kit_items enable row level security;
alter table public.sales enable row level security;

drop policy if exists "products own data" on public.products;
create policy "products own data" on public.products
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "kits own data" on public.kits;
create policy "kits own data" on public.kits
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "kit_items own data" on public.kit_items;
create policy "kit_items own data" on public.kit_items
  for all using (
    exists (select 1 from public.kits k where k.id = kit_id and k.user_id = auth.uid())
  ) with check (
    exists (select 1 from public.kits k where k.id = kit_id and k.user_id = auth.uid())
  );

drop policy if exists "sales own data" on public.sales;
create policy "sales own data" on public.sales
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

truncate table public.sales, public.kit_items, public.kits, public.products;

grant usage on schema public to anon, authenticated;
grant all on table public.products, public.kits, public.kit_items, public.sales to authenticated;
revoke all on table public.products, public.kits, public.kit_items, public.sales from anon;

notify pgrst, 'reload schema';
